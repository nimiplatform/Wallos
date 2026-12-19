<?php

declare(strict_types=1);

// First-boot and startup initializer for Wallos inside a Nimi Electron host profile.
// Expects WALLOS_DOCROOT to point to the staged userData/wallos-data directory.

$docRoot = getenv('WALLOS_DOCROOT');
if (!is_string($docRoot) || $docRoot === '') {
    $docRoot = getcwd() ?: '';
}
$docRootReal = realpath($docRoot);
if ($docRootReal === false) {
    fwrite(STDERR, "WALLOS_DOCROOT does not exist.\n");
    exit(1);
}

$dbDir = $docRootReal . DIRECTORY_SEPARATOR . 'db';
$logosDir = $docRootReal . DIRECTORY_SEPARATOR . 'images' . DIRECTORY_SEPARATOR . 'uploads' . DIRECTORY_SEPARATOR . 'logos';
$avatarsDir = $logosDir . DIRECTORY_SEPARATOR . 'avatars';
$tmpDir = $docRootReal . DIRECTORY_SEPARATOR . '.tmp';
$sessionsDir = $docRootReal . DIRECTORY_SEPARATOR . 'sessions';

foreach ([$dbDir, $logosDir, $avatarsDir, $tmpDir, $sessionsDir] as $dir) {
    if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) {
        fwrite(STDERR, "Failed to create required Wallos directory: {$dir}\n");
        exit(1);
    }
}

$autoSetup = getenv('WALLOS_AUTO_SETUP') !== '0';

// 1. Create database using upstream Wallos script (captures noisy stdout).
ob_start();
try {
    chdir($docRootReal);
    require $docRootReal . DIRECTORY_SEPARATOR . 'endpoints' . DIRECTORY_SEPARATOR . 'cronjobs' . DIRECTORY_SEPARATOR . 'createdatabase.php';
    if (isset($db) && $db instanceof SQLite3) {
        $db->close();
        unset($db);
    }
} finally {
    ob_end_clean();
}

// 2. Run all upstream Wallos SQLite migrations cleanly.
ob_start();
try {
    chdir($docRootReal);
    require $docRootReal . DIRECTORY_SEPARATOR . 'endpoints' . DIRECTORY_SEPARATOR . 'db' . DIRECTORY_SEPARATOR . 'migrate.php';
    if (isset($db) && $db instanceof SQLite3) {
        $db->close();
        unset($db);
    }
} finally {
    ob_end_clean();
}

// 3. Open migrated SQLite DB and optionally initialize single-user local desktop profile.
$dbPath = $dbDir . DIRECTORY_SEPARATOR . 'wallos.db';
$db = new SQLite3($dbPath);
$db->busyTimeout(5000);

$userCount = (int) $db->querySingle('SELECT COUNT(*) FROM user');
if ($userCount === 0 && $autoSetup) {
    chdir($docRootReal);
    require_once $docRootReal . DIRECTORY_SEPARATOR . 'includes' . DIRECTORY_SEPARATOR . 'register_user.php';
    $generatedPassword = bin2hex(random_bytes(24));
    $registration = wallos_register_user($db, [
        'username' => 'local',
        'firstname' => 'Local',
        'lastname' => 'User',
        'email' => 'local@wallos.local',
        'password' => $generatedPassword,
        'confirm_password' => $generatedPassword,
        'main_currency' => 'USD',
        'language' => 'en',
    ]);
    if (!empty($registration['errors'])) {
        fwrite(STDERR, 'Wallos first-run local account setup failed: ' . implode(', ', $registration['errors']) . "\n");
        $db->close();
        exit(1);
    }

    // Enable Wallos's built-in single-user local mode so desktop users open straight into their tracker.
    $db->exec('UPDATE admin SET login_disabled = 1 WHERE id = 1');

    // Seed a login_tokens row for user #1 so remember-me restoration works seamlessly after PHP session GC.
    $userId = (int) ($registration['user_id'] ?? 1);
    $tokenStmt = $db->prepare('INSERT INTO login_tokens (user_id, token) VALUES (:userId, :token)');
    $tokenStmt->bindValue(':userId', $userId, SQLITE3_INTEGER);
    $tokenStmt->bindValue(':token', bin2hex(random_bytes(32)), SQLITE3_TEXT);
    $tokenStmt->execute();

    $userCount = (int) $db->querySingle('SELECT COUNT(*) FROM user');
}

$primaryUser = $db->querySingle('SELECT id, username, api_key FROM user ORDER BY id ASC LIMIT 1', true);
$db->close();

$version = 'unknown';
$versionFile = $docRootReal . DIRECTORY_SEPARATOR . 'includes' . DIRECTORY_SEPARATOR . 'version.php';
if (is_file($versionFile)) {
    require $versionFile;
}
$versionNumber = is_string($version) ? ltrim($version, 'vV') : 'unknown';

$payload = [
    'ok' => true,
    'wallos_version' => $versionNumber,
    'php_version' => PHP_VERSION,
    'sqlite_version' => SQLite3::version()['versionString'] ?? 'unknown',
    'user_count' => $userCount,
    'primary_user_id' => is_array($primaryUser) ? (int) ($primaryUser['id'] ?? 0) : 0,
    'primary_api_key' => is_array($primaryUser) ? (string) ($primaryUser['api_key'] ?? '') : '',
];

echo json_encode($payload, JSON_UNESCAPED_SLASHES) . "\n";
