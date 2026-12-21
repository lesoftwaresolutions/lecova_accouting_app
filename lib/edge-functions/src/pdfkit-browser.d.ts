// PDFKit's browser build (used by the "exports" function) ships without types.
declare module "pdfkit" {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  export const PDFDocument: any;
  export function registerStdFonts(...fonts: unknown[]): void;
}
declare module "pdfkit/standard-fonts/Helvetica" {
  const font: unknown;
  export default font;
}
declare module "pdfkit/standard-fonts/HelveticaBold" {
  const font: unknown;
  export default font;
}
