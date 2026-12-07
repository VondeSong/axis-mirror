import { forwardRef, type SVGProps } from "react";

export type CustomFlashcardIconProps = SVGProps<SVGSVGElement> & {
  size?: number | string;
};

/**
 * Clean 2x2 rounded grid icon for "全部牌组" (zero diagonal sawtooth noise).
 */
export const AllDecksIcon = forwardRef<SVGSVGElement, CustomFlashcardIconProps>(function AllDecksIcon(
  { size = 15, width, height, ...props },
  ref,
) {
  return (
    <svg
      ref={ref}
      xmlns="http://www.w3.org/2000/svg"
      width={width ?? size}
      height={height ?? size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.55"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={props["aria-label"] ? undefined : true}
      {...props}
    >
      <rect x="3" y="3" width="5.8" height="5.8" rx="1.6" />
      <rect x="11.2" y="3" width="5.8" height="5.8" rx="1.6" />
      <rect x="3" y="11.2" width="5.8" height="5.8" rx="1.6" />
      <rect x="11.2" y="11.2" width="5.8" height="5.8" rx="1.6" />
    </svg>
  );
});

/**
 * Landscape stacked index-card icon for individual Flashcard Decks ("牌组").
 * Distinct from portrait document pages and free of Layers3's jagged diamond points.
 */
export const FlashcardDeckIcon = forwardRef<SVGSVGElement, CustomFlashcardIconProps>(function FlashcardDeckIcon(
  { size = 15, width, height, ...props },
  ref,
) {
  return (
    <svg
      ref={ref}
      xmlns="http://www.w3.org/2000/svg"
      width={width ?? size}
      height={height ?? size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.55"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={props["aria-label"] ? undefined : true}
      {...props}
    >
      <path d="M5.6 6.2V4.8A1.8 1.8 0 0 1 7.4 3h8.3a1.8 1.8 0 0 1 1.8 1.8v6.8a1.8 1.8 0 0 1-1.8 1.8h-1.1" opacity="0.55" />
      <rect x="2.5" y="6.2" width="12.1" height="10.3" rx="2.1" />
    </svg>
  );
});

/**
 * Minimalist monochrome folder icon for Deck Folders ("文件夹").
 */
export const DeckFolderIcon = forwardRef<SVGSVGElement, CustomFlashcardIconProps & { open?: boolean }>(
  function DeckFolderIcon({ size = 15, width, height, open = false, ...props }, ref) {
    return (
      <svg
        ref={ref}
        xmlns="http://www.w3.org/2000/svg"
        width={width ?? size}
        height={height ?? size}
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden={props["aria-label"] ? undefined : true}
        {...props}
      >
        {open ? (
          <>
            <path d="M2.6 6.1A1.9 1.9 0 0 1 4.5 4.2h3.3c.52 0 1.01.24 1.33.65l.78.98c.2.25.5.4.82.4h4.77a1.9 1.9 0 0 1 1.9 1.9v.8" />
            <path d="M2.6 9.3h13.7a1.4 1.4 0 0 1 1.35 1.76l-1.08 4.15a1.8 1.8 0 0 1-1.74 1.34H4.4a1.8 1.8 0 0 1-1.8-1.8V6.1Z" />
          </>
        ) : (
          <path d="M2.6 5.9A1.9 1.9 0 0 1 4.5 4h3.35c.53 0 1.03.25 1.35.67l.76.98c.2.26.51.41.84.41h4.7a1.9 1.9 0 0 1 1.9 1.9v6.64a1.9 1.9 0 0 1-1.9 1.9H4.5a1.9 1.9 0 0 1-1.9-1.9V5.9Z" />
        )}
      </svg>
    );
  },
);
