import React from 'react';

interface WallosLogoProps {
  readonly className?: string;
}

/**
 * Authentic Wallos wordmark using Wallos's signature triangle + hollow center +
 * corner accent dot "A" motif, tinted live by the active Wallos accent CSS vars.
 */
export const WallosLogo: React.FC<WallosLogoProps> = ({ className = 'h-7 w-auto' }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 198 52"
    fill="none"
    className={className}
    aria-label="Wallos"
    role="img"
  >
    {/* W */}
    <path
      d="M4 13.5L11.2 38.5H16.6L21.5 22.3L26.4 38.5H31.8L39 13.5H33.2L28.8 30.8L23.9 14.5H19.1L14.2 30.8L9.8 13.5H4Z"
      fill="var(--text-primary)"
    />
    {/* Iconic Wallos A-triangle */}
    <path
      d="M59.5 6.5C61.3 6.5 62.9 7.5 63.7 9.1L77.5 36.2C79 39.2 76.8 42.8 73.4 42.8H45.6C42.2 42.8 40 39.2 41.5 36.2L55.3 9.1C56.1 7.5 57.7 6.5 59.5 6.5Z"
      fill="var(--accent-color)"
    />
    {/* Hollow cutout */}
    <circle cx="59.5" cy="29.4" r="7.2" fill="var(--bg-card)" />
    {/* Signature solid accent corner dot */}
    <circle cx="71.2" cy="36.2" r="6.8" fill="var(--main-color)" />
    {/* llos */}
    <path
      d="M87.5 11.5H93.2V38.5H87.5V11.5ZM99.5 11.5H105.2V38.5H99.5V11.5ZM121.6 18.8C128.4 18.8 133.2 23.3 133.2 29C133.2 34.7 128.4 39.2 121.6 39.2C114.8 39.2 110 34.7 110 29C110 23.3 114.8 18.8 121.6 18.8ZM121.6 23.6C118.1 23.6 115.7 25.9 115.7 29C115.7 32.1 118.1 34.4 121.6 34.4C125.1 34.4 127.5 32.1 127.5 29C127.5 25.9 125.1 23.6 121.6 23.6ZM146.5 18.8C150.7 18.8 153.8 20.1 155.8 22L152.8 25.6C151.3 24.3 149.3 23.4 146.7 23.4C144.3 23.4 142.8 24.3 142.8 25.6C142.8 26.8 144 27.4 147.2 27.9L149.4 28.2C154.3 28.9 156.8 30.8 156.8 34.2C156.8 37.8 153.2 39.5 147.1 39.5C142.2 39.5 138.6 38 136.4 35.8L139.5 32.1C141.3 33.8 143.9 34.9 147.1 34.9C149.8 34.9 151.3 34.1 151.3 32.8C151.3 31.6 150 31 146.9 30.5L144.8 30.2C140.1 29.5 137.4 27.6 137.4 24.2C137.4 20.7 141.1 18.8 146.5 18.8Z"
      fill="var(--text-primary)"
    />
  </svg>
);
