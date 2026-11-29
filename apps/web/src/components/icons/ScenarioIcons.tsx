/** Kleine, schlichte Linien-Icons je Szenario. Rein dekorativ, siehe ScenarioCard. */

export function SupportIcon() {
  return (
    <svg viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.6">
      <circle cx="14" cy="14" r="10" />
      <path d="M14 8.5v3M14 16.5v3M8.5 14h3M16.5 14h3" strokeLinecap="round" />
    </svg>
  );
}

export function HotelIcon() {
  return (
    <svg viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.6">
      <path d="M5 22V9l9-4 9 4v13" strokeLinejoin="round" />
      <path d="M10 22v-7h8v7" strokeLinejoin="round" />
    </svg>
  );
}

export function TechSupportIcon() {
  return (
    <svg viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.6">
      <circle cx="14" cy="14" r="4.2" />
      <path
        d="M14 4.5v3M14 20.5v3M23.5 14h-3M7.5 14h-3M20.4 7.6l-2.1 2.1M9.7 18.3l-2.1 2.1M20.4 20.4l-2.1-2.1M9.7 9.7 7.6 7.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function ShopIcon() {
  return (
    <svg viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.6">
      <path d="M6 10h16l-1.4 11.2a2 2 0 0 1-2 1.8H9.4a2 2 0 0 1-2-1.8Z" strokeLinejoin="round" />
      <path d="M10 10V8a4 4 0 0 1 8 0v2" strokeLinecap="round" />
    </svg>
  );
}

export function EmotiveIcon() {
  return (
    <svg viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.6">
      <path d="M14 23s-8-4.9-8-11a4.6 4.6 0 0 1 8-3 4.6 4.6 0 0 1 8 3c0 6.1-8 11-8 11Z" strokeLinejoin="round" />
    </svg>
  );
}
