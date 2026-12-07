export const insertDividers = {
  dividerDots: "***", dividerDotted: "- - -", dividerBold: "___", pageBreak: '<div class="page-break"></div>',
} as const;

export function dividerStyle(source: string) {
  return Object.entries(insertDividers).find(([, value]) => source === value)?.[0];
}
