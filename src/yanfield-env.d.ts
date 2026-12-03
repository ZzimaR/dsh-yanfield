declare const __YANFIELD_BUILD__: string;

declare module "*.module.css" {
  const classes: Record<string, string>;
  export default classes;
}

declare module "*.css" {
  const content: string;
  export default content;
}

declare module "next" {
  export type Metadata = Record<string, unknown>;
}

declare module "./generated/routes.js" {
  export const routes: Array<{
    pattern: string;
    handlers: Record<string, unknown>;
  }>;
}
