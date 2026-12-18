export type BillingCycle = 'daily' | 'weekly' | 'monthly' | 'yearly' | 'onetime';

export type PaymentMethodKind =
  | 'visa'
  | 'mastercard'
  | 'amex'
  | 'paypal'
  | 'applepay'
  | 'googlepay'
  | 'bank'
  | 'directdebit'
  | 'other';

export interface CurrencyConfig {
  readonly code: string;
  readonly name: string;
  readonly symbol: string;
  /** Exchange rate relative to 1 USD (e.g., EUR ≈ 0.92 means 1 USD = 0.92 EUR). */
  readonly rateToUsd: number;
  readonly zeroDecimal?: boolean;
}

export interface CategoryConfig {
  readonly id: string;
  readonly name: string;
  readonly color: string;
}

export interface HouseholdMember {
  readonly id: string;
  readonly name: string;
  readonly color: string;
}

export interface PaymentMethod {
  readonly id: string;
  readonly name: string;
  readonly kind: PaymentMethodKind;
}

export interface Subscription {
  readonly id: string;
  readonly name: string;
  readonly price: number;
  readonly currencyCode: string;
  readonly cycle: BillingCycle;
  /** Billing interval multiplier (e.g., cycle='monthly', frequency=3 => Quarterly). */
  readonly frequency: number;
  /** ISO date YYYY-MM-DD for next payment (or purchase date for one-time). */
  readonly nextPayment: string;
  /** Optional ISO date YYYY-MM-DD when subscription began. */
  readonly startDate?: string;
  /** Billing day of month (1..31) used to preserve end-of-month clamping across short months. */
  readonly anchorDay?: number;
  readonly categoryId: string;
  readonly payerId: string;
  readonly paymentMethodId: string;
  readonly autoRenew: boolean;
  readonly inactive: boolean;
  readonly url?: string;
  readonly notes?: string;
  readonly brandColor: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type AccentTheme = 'coral' | 'blue' | 'green' | 'purple' | 'yellow';
export type AppearanceMode = 'system' | 'light' | 'dark';
export type SortOption =
  | 'next_payment'
  | 'price_desc'
  | 'price_asc'
  | 'name'
  | 'cycle';
export type SubscriptionViewMode = 'grid' | 'list';
export type AppTab = 'subscriptions' | 'calendar' | 'analytics';

export interface AuditRecommendation {
  readonly id: string;
  readonly title: string;
  readonly kind: 'overlap' | 'annual-savings' | 'unused' | 'optimization';
  readonly description: string;
  readonly estimatedSavings: string;
  readonly relatedSubscriptions: readonly string[];
}

export interface WallosWorkspace {
  readonly version: 1;
  readonly mainCurrency: string;
  readonly monthlyBudget: number;
  readonly showMonthlyEquivalent: boolean;
  readonly showOriginalPrice: boolean;
  readonly disabledToBottom: boolean;
  readonly weekStartsSunday: boolean;
  readonly accentTheme: AccentTheme;
  readonly appearance: AppearanceMode;
  readonly currencies: readonly CurrencyConfig[];
  readonly categories: readonly CategoryConfig[];
  readonly members: readonly HouseholdMember[];
  readonly paymentMethods: readonly PaymentMethod[];
  readonly subscriptions: readonly Subscription[];
  readonly savedAuditRecommendations: readonly AuditRecommendation[];
}
