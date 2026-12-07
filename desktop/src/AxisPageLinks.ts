/** A document link is stored as one ordinary Obsidian wikilink. Its preview is derived on read. */
export type AxisPageChoice = {
  target: string;
  title: string;
  excerpt?: string;
};

export type AxisPageLinks = {
  createChild?: () => string;
  choose(): Promise<AxisPageChoice | null>;
  resolve(target: string): Promise<AxisPageChoice | null>;
  open(target: string): Promise<void>;
};

export function newAxisChildPageTarget(): string {
  return "./axis-pages/" + crypto.randomUUID() + ".md";
}

export function isAxisChildPageTarget(target: string): boolean {
  return /^\.\/axis-pages\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.md$/.test(target);
}
