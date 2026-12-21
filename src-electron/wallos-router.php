<?php

declare(strict_types=1);

// Host-key gate: only the supervising Nimi Electron host (and its internal API calls)
// may talk to this loopback PHP server.
$expectedHostKey = getenv('WALLOS_NIMI_HOST_KEY');
$actualHostKey = $_SERVER['HTTP_X_NIMI_HOST_KEY'] ?? '';
if (
    !is_string($expectedHostKey)
    || $expectedHostKey === ''
    || !is_string($actualHostKey)
    || !hash_equals($expectedHostKey, $actualHostKey)
) {
    http_response_code(403);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'Forbidden';
    exit;
}

// Restore the Electron renderer origin so Wallos builds matching links.
$forwardedHost = $_SERVER['HTTP_X_NIMI_FORWARDED_HOST'] ?? '';
if (is_string($forwardedHost) && preg_match('/^[a-z0-9.\-:\[\]]+$/i', $forwardedHost) === 1) {
    $_SERVER['HTTP_HOST'] = $forwardedHost;
}
$forwardedProto = strtolower((string) ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? ''));
if ($forwardedProto === 'https') {
    $_SERVER['HTTPS'] = 'on';
}

$docRoot = getenv('WALLOS_DOCROOT');
if (!is_string($docRoot) || $docRoot === '') {
    $docRoot = getcwd() ?: '';
}
$docRootReal = realpath($docRoot);
if ($docRootReal === false) {
    http_response_code(500);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'Unable to locate Wallos runtime root.';
    exit;
}

$rawPath = parse_url((string) ($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH);
$requestPath = is_string($rawPath) && $rawPath !== '' ? $rawPath : '/';
$decodedPath = rawurldecode($requestPath);

if (strpos($decodedPath, "\0") !== false) {
    http_response_code(400);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'Bad Request';
    exit;
}

// Internal Nimi health endpoint
if ($decodedPath === '/_nimi/api/health') {
    header('Content-Type: application/json; charset=utf-8');
    $version = 'unknown';
    $versionFile = $docRootReal . DIRECTORY_SEPARATOR . 'includes' . DIRECTORY_SEPARATOR . 'version.php';
    if (is_file($versionFile)) {
        require $versionFile;
    }
    $dbPath = $docRootReal . DIRECTORY_SEPARATOR . 'db' . DIRECTORY_SEPARATOR . 'wallos.db';
    $userCount = 0;
    if (is_file($dbPath)) {
        $db = new SQLite3($dbPath, SQLITE3_OPEN_READONLY);
        $db->busyTimeout(5000);
        $userCount = (int) $db->querySingle('SELECT COUNT(*) FROM user');
        $db->close();
    }
    echo json_encode([
        'ok' => true,
        'wallos_version' => is_string($version) ? ltrim($version, 'vV') : 'unknown',
        'php_version' => PHP_VERSION,
        'sqlite_version' => SQLite3::version()['versionString'] ?? 'unknown',
        'user_count' => $userCount,
    ], JSON_UNESCAPED_SLASHES);
    exit;
}

// Internal Nimi live SQLite subscriptions snapshot endpoint (used by Nimi overlay & integration companion)
if ($decodedPath === '/_nimi/api/subscriptions') {
    header('Content-Type: application/json; charset=utf-8');
    chdir($docRootReal);
    require_once $docRootReal . DIRECTORY_SEPARATOR . 'includes' . DIRECTORY_SEPARATOR . 'currency_rates.php';
    require_once $docRootReal . DIRECTORY_SEPARATOR . 'includes' . DIRECTORY_SEPARATOR . 'session_identity.php';
    require_once $docRootReal . DIRECTORY_SEPARATOR . 'includes' . DIRECTORY_SEPARATOR . 'remember_me.php';

    $dbPath = $docRootReal . DIRECTORY_SEPARATOR . 'db' . DIRECTORY_SEPARATOR . 'wallos.db';
    if (!is_file($dbPath)) {
        http_response_code(503);
        echo json_encode(['ok' => false, 'error' => 'Wallos database is not initialized yet.']);
        exit;
    }

    $db = new SQLite3($dbPath, SQLITE3_OPEN_READONLY);
    $db->busyTimeout(5000);

    $isCompanion = ($_SERVER['HTTP_X_NIMI_COMPANION'] ?? '') === '1';
    $userId = 0;

    $hasSessionCookie = isset($_COOKIE[session_name()])
        && is_string($_COOKIE[session_name()])
        && $_COOKIE[session_name()] !== '';
    $hasRememberCookie = isset($_COOKIE['wallos_login'])
        && is_string($_COOKIE['wallos_login'])
        && $_COOKIE['wallos_login'] !== '';

    if (!$isCompanion || $hasSessionCookie || $hasRememberCookie) {
        $secondsInMonth = 30 * 24 * 60 * 60;
        if (session_status() === PHP_SESSION_NONE) {
            session_set_cookie_params([
                'lifetime' => $secondsInMonth,
                'httponly' => true,
                'samesite' => 'Lax',
            ]);
            session_start();
        }
        if (isset($_SESSION['loggedin']) && $_SESSION['loggedin'] === true && wallos_session_identity_is_current($db)) {
            $userId = (int) ($_SESSION['userId'] ?? 0);
        } elseif ($hasRememberCookie) {
            $restored = restoreSessionFromRememberMeCookie($db);
            if (is_array($restored) && isset($restored['id'])) {
                $userId = (int) $restored['id'];
            }
        }
    }

    // Only auto-select user #1 when single-user login_disabled === 1.
    // When password login is enabled (login_disabled === 0), require a valid authenticated session cookie.
    if ($userId <= 0) {
        $loginDisabled = (int) $db->querySingle('SELECT login_disabled FROM admin LIMIT 1');
        if ($loginDisabled === 1) {
            $firstUser = $db->querySingle('SELECT id FROM user ORDER BY id ASC LIMIT 1');
            $userId = $firstUser !== false && $firstUser !== null ? (int) $firstUser : 0;
        }
    }

    if ($userId <= 0) {
        $db->close();
        http_response_code(401);
        echo json_encode(['ok' => false, 'error' => 'Sign in to Wallos first to read subscriptions.']);
        exit;
    }

    $userStmt = $db->prepare('SELECT id, username, main_currency, budget FROM user WHERE id = :userId');
    $userStmt->bindValue(':userId', $userId, SQLITE3_INTEGER);
    $userRow = $userStmt->execute()->fetchArray(SQLITE3_ASSOC);
    if (!is_array($userRow)) {
        $db->close();
        http_response_code(404);
        echo json_encode(['ok' => false, 'error' => 'Wallos user profile not found.']);
        exit;
    }

    $currencies = [];
    $curStmt = $db->prepare('SELECT id, name, symbol, code, rate FROM currencies WHERE user_id = :userId');
    $curStmt->bindValue(':userId', $userId, SQLITE3_INTEGER);
    $curRes = $curStmt->execute();
    while ($row = $curRes->fetchArray(SQLITE3_ASSOC)) {
        $currencies[(int) $row['id']] = [
            'id' => (int) $row['id'],
            'name' => (string) $row['name'],
            'symbol' => (string) $row['symbol'],
            'code' => (string) $row['code'],
            'rate' => (float) $row['rate'],
        ];
    }

    $mainCurrencyId = (int) ($userRow['main_currency'] ?? 0);
    $mainCurrency = $currencies[$mainCurrencyId] ?? ['id' => $mainCurrencyId, 'name' => 'US Dollar', 'symbol' => '$', 'code' => 'USD', 'rate' => 1.0];

    $categories = [];
    $catStmt = $db->prepare('SELECT id, name FROM categories WHERE user_id = :userId');
    $catStmt->bindValue(':userId', $userId, SQLITE3_INTEGER);
    $catRes = $catStmt->execute();
    while ($row = $catRes->fetchArray(SQLITE3_ASSOC)) {
        $categories[(int) $row['id']] = (string) $row['name'];
    }

    $paymentMethods = [];
    $pmStmt = $db->prepare('SELECT id, name FROM payment_methods WHERE user_id = :userId');
    $pmStmt->bindValue(':userId', $userId, SQLITE3_INTEGER);
    $pmRes = $pmStmt->execute();
    while ($row = $pmRes->fetchArray(SQLITE3_ASSOC)) {
        $paymentMethods[(int) $row['id']] = (string) $row['name'];
    }

    $household = [];
    $hhStmt = $db->prepare('SELECT id, name FROM household WHERE user_id = :userId');
    $hhStmt->bindValue(':userId', $userId, SQLITE3_INTEGER);
    $hhRes = $hhStmt->execute();
    while ($row = $hhRes->fetchArray(SQLITE3_ASSOC)) {
        $household[(int) $row['id']] = (string) $row['name'];
    }

    $cycleNames = [1 => 'Daily', 2 => 'Weekly', 3 => 'Monthly', 4 => 'Yearly', 5 => 'One-time'];
    $computeMonthlyEquivalent = static function (float $convertedPrice, int $cycle, int $frequency): float {
        $freq = max(1, $frequency);
        return match ($cycle) {
            1 => ($convertedPrice * (365.0 / 12.0)) / $freq,
            2 => ($convertedPrice * (52.0 / 12.0)) / $freq,
            3 => $convertedPrice / $freq,
            4 => $convertedPrice / (12.0 * $freq),
            default => 0.0,
        };
    };

    $subStmt = $db->prepare(
        'SELECT id, name, price, currency_id, next_payment, start_date, cycle, frequency, auto_renew, notes, url, inactive, cancellation_date, category_id, payment_method_id, payer_user_id
         FROM subscriptions
         WHERE user_id = :userId
         ORDER BY inactive ASC, next_payment ASC, id ASC'
    );
    $subStmt->bindValue(':userId', $userId, SQLITE3_INTEGER);
    $subRes = $subStmt->execute();

    $subscriptions = [];
    $activeCount = 0;
    $inactiveCount = 0;
    $monthlyTotal = 0.0;

    while ($row = $subRes->fetchArray(SQLITE3_ASSOC)) {
        $currencyId = (int) ($row['currency_id'] ?? $mainCurrencyId);
        $currency = $currencies[$currencyId] ?? $mainCurrency;
        $price = (float) ($row['price'] ?? 0.0);
        $cycle = (int) ($row['cycle'] ?? 3);
        $frequency = max(1, (int) ($row['frequency'] ?? 1));
        $inactive = ((int) ($row['inactive'] ?? 0)) === 1;
        $convertedPrice = $currencyId === $mainCurrency['id']
            ? $price
            : wallos_convert_price($price, $currencyId, $db, $userId);
        $monthlyEquiv = $computeMonthlyEquivalent($convertedPrice, $cycle, $frequency);

        if ($inactive) {
            $inactiveCount++;
        } else {
            $activeCount++;
            $monthlyTotal += $monthlyEquiv;
        }

        $subscriptions[] = [
            'id' => (int) $row['id'],
            'name' => (string) ($row['name'] ?? ''),
            'price' => round($price, 2),
            'price_in_main_currency' => round($convertedPrice, 2),
            'monthly_equivalent' => round($monthlyEquiv, 2),
            'currency_id' => $currencyId,
            'currency_code' => $currency['code'],
            'currency_symbol' => $currency['symbol'],
            'cycle' => $cycle,
            'cycle_name' => $cycleNames[$cycle] ?? 'Monthly',
            'frequency' => $frequency,
            'next_payment' => (string) ($row['next_payment'] ?? ''),
            'start_date' => (string) ($row['start_date'] ?? ''),
            'auto_renew' => ((int) ($row['auto_renew'] ?? 1)) === 1,
            'inactive' => $inactive,
            'cancellation_date' => (string) ($row['cancellation_date'] ?? ''),
            'category_name' => $categories[(int) ($row['category_id'] ?? 0)] ?? 'No category',
            'payment_method_name' => $paymentMethods[(int) ($row['payment_method_id'] ?? 0)] ?? 'Unknown',
            'payer_name' => $household[(int) ($row['payer_user_id'] ?? 0)] ?? (string) $userRow['username'],
            'notes' => (string) ($row['notes'] ?? ''),
            'url' => (string) ($row['url'] ?? ''),
        ];
    }

    $db->close();

    echo json_encode([
        'ok' => true,
        'user_id' => $userId,
        'main_currency' => $mainCurrency,
        'monthly_budget' => (float) ($userRow['budget'] ?? 0),
        'active_count' => $activeCount,
        'inactive_count' => $inactiveCount,
        'monthly_total' => round($monthlyTotal, 2),
        'yearly_total' => round($monthlyTotal * 12.0, 2),
        'subscriptions' => $subscriptions,
    ], JSON_UNESCAPED_SLASHES);
    exit;
}

// Reject raw or decoded paths containing backslashes, traversal segments ('..'), or non-rooted paths.
if (
    !str_starts_with($decodedPath, '/')
    || str_contains($requestPath, '\\')
    || str_contains($decodedPath, '\\')
    || in_array('..', explode('/', $decodedPath), true)
) {
    http_response_code(403);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'Forbidden';
    exit;
}

$isBlockedCanonicalPath = static function (string $canonicalRel): bool {
    $lower = strtolower($canonicalRel);
    // Block dotfiles/dotdirs anywhere in the canonical path.
    if (str_contains($lower, '/.')) {
        return true;
    }
    $blockedPrefixes = [
        '/db/',
        '/.tmp/',
        '/sessions/',
        '/includes/',
        '/migrations/',
        '/libs/',
        '/endpoints/cronjobs/',
    ];
    foreach ($blockedPrefixes as $prefix) {
        if (str_starts_with($lower, $prefix) || $lower === rtrim($prefix, '/')) {
            return true;
        }
    }
    if (
        in_array($lower, ['/php.ini', '/php-errors.log', '/.wallos-sync-stamp', '/.htaccess'], true)
        || preg_match('/\.(db|db-wal|db-shm|db-journal|sqlite[a-z0-9_-]*|ini|log|bak|sql|phtml|phar)$/i', $lower) === 1
    ) {
        return true;
    }
    // Block PHP execution anywhere inside /images/ (prevents uploaded PHP execution under /images/uploads/).
    if (str_starts_with($lower, '/images/') && str_ends_with($lower, '.php')) {
        return true;
    }
    return false;
};

$isAllowedPublicStaticPath = static function (string $canonicalRel): bool {
    $lower = strtolower($canonicalRel);
    foreach (['/styles/', '/scripts/', '/images/', '/webfonts/'] as $prefix) {
        if (str_starts_with($lower, $prefix)) {
            return true;
        }
    }
    return in_array($lower, ['/manifest.json', '/favicon.ico', '/robots.txt', '/service-worker.js'], true);
};

// Resolve directory index '/' -> '/index.php'
$normalizedInputPath = '/' . ltrim($decodedPath, '/');
$targetRelPath = $normalizedInputPath === '/' ? '/index.php' : $normalizedInputPath;

// Canonicalize via realpath() FIRST and enforce all security rules on the canonical docroot-relative path.
$candidatePath = realpath($docRootReal . DIRECTORY_SEPARATOR . ltrim($targetRelPath, '/'));
$docPrefix = rtrim($docRootReal, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR;
$withinDocRoot = $candidatePath !== false && (
    PHP_OS_FAMILY === 'Windows'
        ? stripos($candidatePath, $docPrefix) === 0
        : str_starts_with($candidatePath, $docPrefix)
);

if ($candidatePath !== false && !$withinDocRoot) {
    http_response_code(403);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'Forbidden';
    exit;
}

if ($candidatePath === false) {
    // Non-existent target: still fail closed with 403 for blocked canonical locations so existence is never leaked.
    $lexicalParts = [];
    foreach (explode('/', $targetRelPath) as $part) {
        if ($part === '' || $part === '.') {
            continue;
        }
        $lexicalParts[] = $part;
    }
    $lexicalRel = '/' . implode('/', $lexicalParts);
    if ($isBlockedCanonicalPath($lexicalRel)) {
        http_response_code(403);
        header('Content-Type: text/plain; charset=utf-8');
        echo 'Forbidden';
        exit;
    }
    http_response_code(404);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'Not Found';
    exit;
}

$canonicalRel = '/' . str_replace('\\', '/', substr($candidatePath, strlen($docPrefix)));

if ($isBlockedCanonicalPath($canonicalRel)) {
    http_response_code(403);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'Forbidden';
    exit;
}

if (!is_file($candidatePath)) {
    http_response_code(404);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'Not Found';
    exit;
}

// Serve static non-PHP files directly via PHP built-in server ONLY if strictly in the public static allowlist.
if (!str_ends_with(strtolower($canonicalRel), '.php')) {
    if (!$isAllowedPublicStaticPath($canonicalRel)) {
        http_response_code(403);
        header('Content-Type: text/plain; charset=utf-8');
        echo 'Forbidden';
        exit;
    }
    return false;
}

// Execute real upstream Wallos PHP script with canonical SCRIPT_FILENAME / SCRIPT_NAME / PHP_SELF / CWD.
$_SERVER['SCRIPT_FILENAME'] = $candidatePath;
$_SERVER['SCRIPT_NAME'] = $canonicalRel;
$_SERVER['PHP_SELF'] = $canonicalRel;
chdir(dirname($candidatePath));

// Upstream login.php omits exit() after header("Location: .") when login_disabled == 1,
// which proceeds into OIDC queries against the already-closed SQLite3 handle on PHP 8.5.
// Handle the login_disabled == 1 auto-login cleanly here with an explicit exit().
if (strtolower($canonicalRel) === '/login.php' && ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') {
    $dbPath = $docRootReal . DIRECTORY_SEPARATOR . 'db' . DIRECTORY_SEPARATOR . 'wallos.db';
    if (is_file($dbPath)) {
        require_once $docRootReal . DIRECTORY_SEPARATOR . 'includes' . DIRECTORY_SEPARATOR . 'session_identity.php';
        $db = new SQLite3($dbPath);
        $db->busyTimeout(5000);
        $adminRow = $db->querySingle('SELECT login_disabled FROM admin LIMIT 1', true);
        if (is_array($adminRow) && ((int) ($adminRow['login_disabled'] ?? 0)) === 1) {
            $userStmt = $db->prepare('SELECT id, username, main_currency, language FROM user WHERE id = :id');
            $userStmt->bindValue(':id', 1, SQLITE3_INTEGER);
            $userRow = $userStmt->execute()->fetchArray(SQLITE3_ASSOC);
            if (is_array($userRow)) {
                $secondsInMonth = 30 * 24 * 60 * 60;
                $cookieExpire = time() + $secondsInMonth;
                if (session_status() === PHP_SESSION_NONE) {
                    session_set_cookie_params([
                        'lifetime' => $secondsInMonth,
                        'httponly' => true,
                        'samesite' => 'Lax',
                    ]);
                    session_start();
                }
                session_regenerate_id(true);
                $_SESSION['username'] = (string) $userRow['username'];
                $_SESSION['loggedin'] = true;
                $_SESSION['main_currency'] = (int) $userRow['main_currency'];
                $_SESSION['userId'] = (int) $userRow['id'];
                wallos_session_bind_credentials($db);

                setcookie('language', (string) ($userRow['language'] ?: 'en'), [
                    'expires' => $cookieExpire,
                    'samesite' => 'Lax',
                ]);
                if (!isset($_COOKIE['sortOrder'])) {
                    setcookie('sortOrder', 'next_payment', [
                        'expires' => $cookieExpire,
                        'samesite' => 'Lax',
                    ]);
                }
                $settingsRow = $db->querySingle('SELECT color_theme FROM settings WHERE user_id = 1 LIMIT 1', true);
                setcookie('colorTheme', (string) ($settingsRow['color_theme'] ?? 'blue'), [
                    'expires' => $cookieExpire,
                    'samesite' => 'Lax',
                ]);
                $cookieValue = $userRow['username'] . '|abc123ABC|' . $userRow['main_currency'];
                setcookie('wallos_login', $cookieValue, [
                    'expires' => $cookieExpire,
                    'samesite' => 'Lax',
                    'httponly' => true,
                ]);
                $db->close();
                header('Location: .');
                exit;
            }
        }
        $db->close();
        unset($db);
    }
}

$injectOverlay = getenv('WALLOS_NIMI_OVERLAY') === '1';
if ($injectOverlay) {
    ob_start(static function (string $buffer): string {
        $contentType = '';
        $hasLocation = false;
        foreach (headers_list() as $headerLine) {
            if (stripos($headerLine, 'Location:') === 0) {
                $hasLocation = true;
            } elseif (stripos($headerLine, 'Content-Type:') === 0) {
                $contentType = trim(substr($headerLine, strlen('Content-Type:')));
            }
        }
        if ($hasLocation) {
            return $buffer;
        }
        if ($contentType !== '' && stripos($contentType, 'text/html') !== 0) {
            return $buffer;
        }
        $bodyPos = strripos($buffer, '</body>');
        if ($bodyPos === false) {
            return $buffer;
        }
        $headPos = strripos($buffer, '</head>');
        if ($headPos !== false) {
            $cssTag = "\n  <link rel=\"stylesheet\" href=\"/_nimi/nimi-overlay.css\">\n";
            $buffer = substr($buffer, 0, $headPos) . $cssTag . substr($buffer, $headPos);
            $bodyPos = strripos($buffer, '</body>');
        }
        if ($bodyPos !== false) {
            $jsTag = "\n<script type=\"module\" src=\"/_nimi/nimi-overlay.js\"></script>\n";
            $buffer = substr($buffer, 0, $bodyPos) . $jsTag . substr($buffer, $bodyPos);
        }
        return $buffer;
    });
}

require $candidatePath;
