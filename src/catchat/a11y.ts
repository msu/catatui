// "a11y_check" tool: find common accessibility problems in a PDF, Word, or HTML file, or in all of these files in a folder.
// It finds problems that a program can find. It does not prove that a file conforms to WCAG or PDF/UA.
// See src/md/features/accessibility.md.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, isAbsolute, join, relative } from "node:path";
import { Type } from "typebox";
import { fullPath } from "./documents.ts";
import { badLinkText } from "./markdown.ts";

export interface Finding { level: "error" | "warning"; text: string }
export interface Report { kind: string; summary: string; findings: Finding[]; passed: string[] }

const MAX_PAGES = 200;
const MAX_LISTED = 5;
// A folder audit checks at most this number of documents.
export const MAX_FILES = 100;
const DOCUMENT = /\.(pdf|docx|html?)$/i;
const LIMITS = "Limits: this check finds common problems only. A person must still check that the alt text is correct, that the reading order is logical, " +
  "that color is not the only way to show meaning, and that the language is clear. For PDF/UA conformance, use a validator such as veraPDF or PAC.";

// The PDF, Word, and HTML files in a folder and its subfolders, in name order. It does not go into hidden folders
// or node_modules, and it skips the lock files of Word (~$name.docx). It stops after MAX_FILES + 1 files.
export function findDocuments(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    const entries = readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (out.length > MAX_FILES) return;
      if (e.name.startsWith(".") || e.name.startsWith("~$") || e.name === "node_modules") continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && DOCUMENT.test(e.name)) out.push(p);
    }
  };
  walk(dir);
  return out;
}

// Many findings of one kind become one finding with some examples.
function group(findings: Finding[], level: Finding["level"], what: string, items: string[], fix: string) {
  if (!items.length) return;
  const shown = items.slice(0, MAX_LISTED).map((s) => `"${s}"`).join(", ");
  const more = items.length > MAX_LISTED ? ` and ${items.length - MAX_LISTED} more` : "";
  findings.push({ level, text: `${items.length} ${what}: ${shown}${more}. ${fix}` });
}

function headingOrder(levels: { level: number; text: string }[], findings: Finding[], passed: string[]) {
  if (!levels.length) {
    findings.push({ level: "warning", text: "The document has no headings. Add headings, so that screen reader users can move through it." });
    return;
  }
  const skips: string[] = [];
  let prev = 0;
  for (const h of levels) {
    if (h.level > prev + 1) skips.push(`${h.text.slice(0, 60)} (level ${h.level} after ${prev})`);
    prev = h.level;
  }
  if (skips.length) group(findings, "warning", "headings skip a level", skips, "Do not skip heading levels (for example, level 1 then level 3).");
  else passed.push(`${levels.length} headings in order`);
}

// ---- PDF ----

interface StructNode { role?: string; alt?: string; lang?: string; children?: StructNode[]; type?: string }

type PdfDocument = Awaited<ReturnType<(typeof import("unpdf"))["getDocumentProxy"]>>;
type PdfPage = Awaited<ReturnType<PdfDocument["getPage"]>>;

// What the scan of the PDF pages finds.
interface PdfScan {
  pages: number;
  chars: number;
  structPages: number;
  // The number of structure nodes of each role.
  roles: Map<string, number>;
  headings: { level: number; text: string }[];
  // The pages of the figures that have no alt text.
  figures: string[];
  // The number of header cells (TH) in each table.
  tables: number[];
  unembedded: Set<string>;
}

// A PDF dictionary can come as a Map or as a plain object.
function pdfField(dictionary: unknown, key: string): unknown {
  if (dictionary instanceof Map) {
    return dictionary.get(key);
  }
  return (dictionary as Record<string, unknown> | null)?.[key];
}

// If the PDF has a title, the window must show it.
async function checkPdfTitle(pdf: PdfDocument, info: Record<string, unknown>, findings: Finding[], passed: string[]) {
  const title = typeof info.Title === "string" ? info.Title.trim() : "";
  if (!title) {
    findings.push({ level: "error", text: "The PDF has no title. Set the document title (Title in the document properties)." });
    return;
  }
  passed.push(`title "${title}"`);
  const showsTitle = pdfField(await pdf.getViewerPreferences(), "DisplayDocTitle") === true;
  if (!showsTitle) {
    findings.push({ level: "warning", text: "The window shows the file name, not the title. Set DisplayDocTitle to true (\"Show document title\" in the PDF settings)." });
  }
}

function checkPdfLanguage(info: Record<string, unknown>, findings: Finding[], passed: string[]) {
  const lang = typeof info.Language === "string" ? info.Language : "";
  if (!lang) {
    findings.push({ level: "error", text: "The PDF has no language. Set the document language, so that screen readers use the correct voice." });
  } else {
    passed.push(`language ${lang}`);
  }
}

// Returns true if the PDF says that it is tagged.
async function checkPdfTagged(pdf: PdfDocument, findings: Finding[]): Promise<boolean> {
  const tagged = pdfField(await pdf.getMarkInfo(), "Marked") === true;
  if (!tagged) {
    findings.push({ level: "error", text: "The PDF is not tagged. Screen readers cannot find headings, lists, tables, or the reading order. Make the PDF again with tags (for example with pdf_write)." });
  }
  return tagged;
}

// Count the roles, headings, figures without alt text, and table header cells in one structure tree.
function walkPdfStructure(node: StructNode, inTable: boolean, pageNumber: number, scan: PdfScan) {
  const role = node.role;
  if (role) {
    scan.roles.set(role, (scan.roles.get(role) ?? 0) + 1);
  }
  const heading = role ? /^H([1-6])$/.exec(role) : null;
  if (heading) {
    scan.headings.push({ level: Number(heading[1]), text: `page ${pageNumber}` });
  }
  if (role === "Figure" && !node.alt?.trim()) {
    scan.figures.push(`page ${pageNumber}`);
  }
  const isTable = role === "Table";
  if (isTable) {
    scan.tables.push(0);
  }
  if (role === "TH" && inTable) {
    scan.tables[scan.tables.length - 1]++;
  }
  for (const child of node.children ?? []) {
    walkPdfStructure(child, inTable || isTable, pageNumber, scan);
  }
}

// Add the names of the fonts that the page uses but that are not embedded.
async function findUnembeddedFonts(page: PdfPage, setFontOperator: number, unembedded: Set<string>) {
  const ops = await page.getOperatorList();
  ops.fnArray.forEach((fn: number, i: number) => {
    if (fn !== setFontOperator) {
      return;
    }
    const id = ops.argsArray[i][0];
    try {
      const font = page.commonObjs.get(id) as { name?: string; missingFile?: boolean };
      if (font?.missingFile) {
        unembedded.add(font.name ?? id);
      }
    } catch { /* The font did not load. */ }
  });
}

async function scanPdfPages(pdf: PdfDocument, setFontOperator: number): Promise<PdfScan> {
  const pages = Math.min(pdf.numPages, MAX_PAGES);
  const scan: PdfScan = { pages, chars: 0, structPages: 0, roles: new Map(), headings: [], figures: [], tables: [], unembedded: new Set() };
  for (let pageNumber = 1; pageNumber <= pages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const text = await page.getTextContent();
    scan.chars += text.items.reduce((n: number, it: { str?: string }) => n + (it.str?.trim().length ?? 0), 0);
    const tree = (await page.getStructTree()) as StructNode | null;
    if (tree?.children?.length) {
      scan.structPages++;
    }
    if (tree) {
      walkPdfStructure(tree, false, pageNumber, scan);
    }
    await findUnembeddedFonts(page, setFontOperator, scan.unembedded);
  }
  return scan;
}

function checkPdfText(scan: PdfScan, findings: Finding[], passed: string[]) {
  if (scan.chars === 0) {
    findings.push({ level: "error", text: "The PDF has no text. It can be scanned images. Screen readers cannot read it. Run OCR (text recognition), or make the PDF from the source document." });
  } else {
    passed.push("the PDF has text");
  }
}

// The checks of the structure tree. Use them only if some pages have a structure tree.
function checkPdfStructure(scan: PdfScan, findings: Finding[], passed: string[]) {
  passed.push(`tagged (structure on ${scan.structPages} of ${scan.pages} pages)`);
  if (scan.structPages < scan.pages) {
    findings.push({ level: "warning", text: `${scan.pages - scan.structPages} pages have no tags. Their content is not in the reading order.` });
  }
  // A heading of type H (not H1 to H6) has no level. Count it as present.
  const typeHCount = scan.roles.get("H");
  if (!scan.headings.length && typeHCount) {
    passed.push(`${typeHCount} headings (type H)`);
  } else {
    headingOrder(scan.headings, findings, passed);
  }
  group(findings, "error", "figures have no alt text", scan.figures, "Add alt text that says what each image shows. If an image is only decoration, mark it as an artifact.");
  const figureCount = scan.roles.get("Figure") ?? 0;
  if (figureCount > 0 && !scan.figures.length) {
    passed.push(`${figureCount} figures with alt text`);
  }
  const noHeader = scan.tables.filter((n) => n === 0).length;
  if (noHeader) {
    findings.push({ level: "error", text: `${noHeader} of ${scan.tables.length} tables have no header cells (TH). Mark the header row, so that screen readers can say the column of each cell.` });
  } else if (scan.tables.length) {
    passed.push(`${scan.tables.length} tables with header cells`);
  }
}

function checkPdfFonts(scan: PdfScan, findings: Finding[], passed: string[]) {
  if (scan.unembedded.size) {
    group(findings, "error", "fonts are not embedded", [...scan.unembedded], "Embed all fonts (PDF/UA requires this). Text in a font that is not embedded can show or read incorrectly.");
  } else if (scan.chars) {
    passed.push("all fonts are embedded");
  }
}

export async function checkPdf(data: Uint8Array): Promise<Report> {
  const { getDocumentProxy, getResolvedPDFJS } = await import("unpdf");
  const { OPS } = await getResolvedPDFJS();
  const raw = Buffer.from(data).toString("latin1");
  const pdf = await getDocumentProxy(new Uint8Array(data));
  const findings: Finding[] = [];
  const passed: string[] = [];

  const { info } = (await pdf.getMetadata()) as { info: Record<string, unknown> };
  await checkPdfTitle(pdf, info, findings, passed);
  checkPdfLanguage(info, findings, passed);
  const tagged = await checkPdfTagged(pdf, findings);

  const scan = await scanPdfPages(pdf, OPS.setFont);
  checkPdfText(scan, findings, passed);
  if (tagged && scan.structPages === 0) {
    findings.push({ level: "error", text: "The PDF says that it is tagged, but it has no structure tree. Make the PDF again with tags." });
  }
  if (scan.structPages > 0) {
    checkPdfStructure(scan, findings, passed);
  }
  checkPdfFonts(scan, findings, passed);
  if (/pdfuaid:part/.test(raw)) {
    passed.push("the PDF says that it conforms to PDF/UA");
  }

  const scope = pdf.numPages > MAX_PAGES ? ` (checked the first ${MAX_PAGES} pages)` : "";
  return { kind: "PDF", summary: `${pdf.numPages} pages${scope}`, findings, passed };
}

// ---- Word ----

const attr = (xml: string, name: string) => new RegExp(`${name}="([^"]*)"`).exec(xml)?.[1];
const wText = (xml: string) => [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join("").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"');

// Contrast ratio of a text color on white (WCAG 2 formula).
export function contrastOnWhite(hex: string): number {
  const c = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const lum = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  return 1.05 / (lum + 0.05);
}

// The XML parts of a .docx file that the Word checks read. A part that is not in the file is "".
interface WordParts { doc: string; core: string; styles: string; settings: string }

// What the paragraph scan of a Word document finds.
interface WordParagraphs {
  headings: { level: number; text: string }[];
  fakeHeadings: string[];
  typedListItems: string[];
  emptyRuns: number;
}

async function readWordParts(data: Buffer): Promise<WordParts> {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(data);
  const read = async (name: string) => (await zip.file(name)?.async("string")) ?? "";
  const names = ["word/document.xml", "docProps/core.xml", "word/styles.xml", "word/settings.xml"];
  const [doc, core, styles, settings] = await Promise.all(names.map(read));
  if (!doc) {
    throw new Error("The file has no word/document.xml. It is not a Word .docx file.");
  }
  return { doc, core, styles, settings };
}

function checkWordTitle(core: string, findings: Finding[], passed: string[]) {
  const title = /<dc:title>([^<]*)<\/dc:title>/.exec(core)?.[1]?.trim();
  if (!title) {
    findings.push({ level: "error", text: "The document has no title. Set it in File > Info > Properties > Title." });
  } else {
    passed.push(`title "${title}"`);
  }
}

// The default language is in styles.xml. If it is not there, use the theme font language in settings.xml.
function checkWordLanguage(word: WordParts, findings: Finding[], passed: string[]) {
  const defaultLanguage = /<w:docDefaults>[\s\S]*?<w:lang [^>]*w:val="([^"]+)"/.exec(word.styles)?.[1];
  const themeFontLanguage = /<w:themeFontLang [^>]*>/.exec(word.settings)?.[0] ?? "";
  const lang = defaultLanguage ?? attr(themeFontLanguage, "w:val");
  if (!lang) {
    findings.push({ level: "warning", text: "The document has no default language. Set it in Review > Language." });
  } else {
    passed.push(`language ${lang}`);
  }
}

// Heading styles: the style id can be in another language, so use the style name ("heading 1").
function wordHeadingStyles(styles: string): Map<string, number> {
  const headingStyle = new Map<string, number>();
  for (const m of styles.matchAll(/<w:style [^>]*w:styleId="([^"]+)"[^>]*>([\s\S]*?)<\/w:style>/g)) {
    const name = /<w:name w:val="([^"]+)"/.exec(m[2])?.[1] ?? "";
    const heading = /^heading ([1-9])$/i.exec(name);
    if (heading) {
      headingStyle.set(m[1], Number(heading[1]));
    } else if (/^title$/i.test(name)) {
      headingStyle.set(m[1], 1);
    }
  }
  return headingStyle;
}

// The heading level of a paragraph from its style or its outline level, or 0 if it is not a heading.
function wordHeadingLevel(paragraph: string, headingStyle: Map<string, number>): number {
  const style = /<w:pStyle w:val="([^"]+)"/.exec(paragraph)?.[1];
  const styleLevel = style ? headingStyle.get(style) : undefined;
  if (styleLevel) {
    return styleLevel;
  }
  // Word outline levels start at 0. No outline level gives 0.
  const outlineLevel = Number(/<w:outlineLvl w:val="(\d)"/.exec(paragraph)?.[1] ?? -1);
  return outlineLevel + 1;
}

// A body paragraph (not a heading, not in a table) can look like a heading or a list item but not be one.
function findWordLookalikes(paragraph: string, text: string, found: WordParagraphs) {
  const runs = [...paragraph.matchAll(/<w:r(?:\s[^>]*)?>([\s\S]*?)<\/w:r>/g)].filter((r) => wText(r[1]).trim());
  const allBold = runs.length > 0 && runs.every((r) => /<w:b\/>|<w:b w:val="(1|true|on)"\/>/.test(r[1]));
  const isShort = text.length <= 80;
  const endsWithPunctuation = /[.:;,]$/.test(text);
  if (allBold && isShort && !endsWithPunctuation) {
    found.fakeHeadings.push(text.slice(0, 60));
  }
  const isWordList = /<w:numPr>/.test(paragraph);
  const startsWithTypedMark = /^([••●\-*]|\d+[.)])\s/.test(text);
  if (!isWordList && startsWithTypedMark) {
    found.typedListItems.push(text.slice(0, 40));
  }
}

function scanWordParagraphs(doc: string, headingStyle: Map<string, number>): WordParagraphs {
  // Mark the paragraphs in tables, so that the scan knows which paragraphs are in a cell.
  const body = doc.replace(/<w:tbl>[\s\S]*?<\/w:tbl>/g, (t) => t.replace(/<w:p[ >]/g, "<w:p data-cell "));
  const found: WordParagraphs = { headings: [], fakeHeadings: [], typedListItems: [], emptyRuns: 0 };
  let emptyInRow = 0;
  for (const m of body.matchAll(/<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>|<w:p(?:\s[^>]*)?\/>/g)) {
    const paragraph = m[1] ?? "";
    const text = wText(paragraph).trim();
    const inCell = m[0].startsWith("<w:p data-cell");
    const hasPicture = /<w:drawing|<w:pict/.test(paragraph);
    if (!text && !hasPicture) {
      // Empty paragraphs in a table cell do not count.
      if (!inCell) {
        emptyInRow++;
        if (emptyInRow === 3) {
          found.emptyRuns++;
        }
      }
      continue;
    }
    emptyInRow = 0;
    const level = wordHeadingLevel(paragraph, headingStyle);
    if (level > 0) {
      found.headings.push({ level, text });
    } else if (!inCell) {
      findWordLookalikes(paragraph, text, found);
    }
  }
  return found;
}

function checkWordParagraphs(word: WordParts, findings: Finding[], passed: string[]): WordParagraphs {
  const found = scanWordParagraphs(word.doc, wordHeadingStyles(word.styles));
  headingOrder(found.headings, findings, passed);
  group(findings, "warning", "short bold paragraphs look like headings but are not", found.fakeHeadings, "Use a Heading style for them, so that screen readers find them.");
  group(findings, "warning", "paragraphs look like typed list items", found.typedListItems, "Use Word bullets or numbering (Home > Bullets), not typed characters.");
  if (found.emptyRuns) {
    findings.push({ level: "warning", text: `${found.emptyRuns} places use 3 or more empty paragraphs for space. Screen readers say "blank" for each. Use paragraph spacing or a page break.` });
  }
  return found;
}

// Returns the number of images.
function checkWordImages(doc: string, findings: Finding[], passed: string[]): number {
  const images = [...doc.matchAll(/<wp:docPr ([^>]*?)\/?>([\s\S]*?<\/wp:docPr>)?/g)];
  const noAlt = images.filter((m) => !attr(m[1], "descr")?.trim() && !/decorative[^>]*val="1"/.test(m[0])).map((m) => attr(m[1], "name") ?? "image");
  group(findings, "error", "images have no alt text", noAlt, "Right-click each image > View Alt Text, and say what it shows. If an image is only decoration, select \"Mark as decorative\".");
  if (images.length && !noAlt.length) {
    passed.push(`${images.length} images with alt text or marked as decorative`);
  }
  return images.length;
}

// A table has a header row if its first row repeats as a header. Returns the number of tables.
function checkWordTables(doc: string, findings: Finding[], passed: string[]): number {
  const tables = [...doc.matchAll(/<w:tbl>([\s\S]*?)<\/w:tbl>/g)];
  const hasHeaderRow = (table: string) => {
    const firstRow = /<w:tr[ >][\s\S]*?<\/w:tr>/.exec(table)?.[0] ?? "";
    return /<w:tblHeader(\/>| w:val="(1|true|on)")/.test(firstRow);
  };
  const noHeader = tables.filter((t) => !hasHeaderRow(t[1])).length;
  if (noHeader) {
    findings.push({ level: "warning", text: `${noHeader} of ${tables.length} tables have no header row. Select the first row, then Table Properties > Row > "Repeat as header row at the top of each page".` });
  } else if (tables.length) {
    passed.push(`${tables.length} tables with a header row`);
  }
  return tables.length;
}

function checkWordLinks(doc: string, findings: Finding[]) {
  const links = [...doc.matchAll(/<w:hyperlink[^>]*>([\s\S]*?)<\/w:hyperlink>/g)].map((m) => wText(m[1]).trim()).filter(badLinkText);
  group(findings, "warning", "links do not say where they go", links, "Use link text that names the target, not \"click here\" or the address.");
}

function checkWordContrast(doc: string, findings: Finding[]) {
  const colors = new Set([...doc.matchAll(/<w:color w:val="([0-9A-Fa-f]{6})"/g)].map((m) => m[1].toUpperCase()));
  const low = [...colors].filter((c) => contrastOnWhite(c) < 4.5);
  group(findings, "warning", "text colors have low contrast on white", low.map((c) => `#${c} (${contrastOnWhite(c).toFixed(1)}:1)`), "Use colors with a contrast of 4.5:1 or more for normal text.");
}

export async function checkDocx(data: Buffer): Promise<Report> {
  const word = await readWordParts(data);
  const findings: Finding[] = [];
  const passed: string[] = [];
  checkWordTitle(word.core, findings, passed);
  checkWordLanguage(word, findings, passed);
  const paragraphs = checkWordParagraphs(word, findings, passed);
  const imageCount = checkWordImages(word.doc, findings, passed);
  const tableCount = checkWordTables(word.doc, findings, passed);
  checkWordLinks(word.doc, findings);
  checkWordContrast(word.doc, findings);
  return { kind: "Word", summary: `${paragraphs.headings.length} headings, ${imageCount} images, ${tableCount} tables`, findings, passed };
}

// ---- HTML ----

export function checkHtml(html: string): Report {
  const findings: Finding[] = [];
  const passed: string[] = [];
  const strip = (s: string) => s.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  const lang = attr(/<html\b[^>]*>/i.exec(html)?.[0] ?? "", "lang");
  if (!lang) findings.push({ level: "error", text: "The <html> element has no lang attribute. Add one, for example <html lang=\"en\">." });
  else passed.push(`language ${lang}`);
  const title = strip(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "");
  if (!title) findings.push({ level: "error", text: "The page has no <title>. Add a title that says what the page is." });
  else passed.push(`title "${title}"`);
  const imgs = [...html.matchAll(/<img\b[^>]*>/gi)];
  const noAlt = imgs.filter((m) => !/\salt\s*=/i.test(m[0]) && !/role\s*=\s*["']?presentation/i.test(m[0])).map((m) => attr(m[0], "src") ?? "image");
  group(findings, "error", "images have no alt attribute", noAlt, "Add alt text that says what each image shows. For decoration only, use alt=\"\".");
  if (imgs.length && !noAlt.length) passed.push(`${imgs.length} images with alt`);
  const headings = [...html.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)].map((m) => ({ level: Number(m[1]), text: strip(m[2]) }));
  headingOrder(headings, findings, passed);
  const tables = [...html.matchAll(/<table\b[\s\S]*?<\/table>/gi)];
  const noTh = tables.filter((t) => !/<th\b/i.test(t[0])).length;
  if (noTh) findings.push({ level: "warning", text: `${noTh} of ${tables.length} tables have no <th> cells. Use <th> for the header cells. If the table is only for layout, use CSS.` });
  else if (tables.length) passed.push(`${tables.length} tables with <th>`);
  const links = [...html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)].filter((m) => !/aria-label\s*=/i.test(m[0])).map((m) => strip(m[1]));
  group(findings, "warning", "links do not say where they go", links.filter((t) => !t || badLinkText(t)).map((t) => t || "(no text)"), "Use link text that names the target.");
  const ids = new Set([...html.matchAll(/<label\b[^>]*\bfor\s*=\s*["']([^"']+)/gi)].map((m) => m[1]));
  const fields = [...html.matchAll(/<(input|select|textarea)\b[^>]*>/gi)].filter((m) => !/type\s*=\s*["']?(hidden|submit|button|reset|image)/i.test(m[0]));
  const unlabeled = fields.filter((m) => !/aria-label(ledby)?\s*=|\stitle\s*=/i.test(m[0]) && !ids.has(attr(m[0], "id") ?? "\0")).map((m) => attr(m[0], "name") ?? attr(m[0], "id") ?? m[1]);
  group(findings, "error", "form fields have no label", unlabeled, "Add a <label for=\"id\"> for each field.");
  return { kind: "HTML", summary: `${headings.length} headings, ${imgs.length} images, ${tables.length} tables`, findings, passed };
}

export async function checkFile(path: string): Promise<Report> {
  const ext = extname(path).toLowerCase();
  const data = readFileSync(path);
  if (ext === ".pdf") return checkPdf(new Uint8Array(data));
  if (ext === ".docx") return checkDocx(data);
  if (ext === ".html" || ext === ".htm") return checkHtml(data.toString("utf8"));
  throw new Error(`a11y_check cannot check ${ext || "this"} files. It checks .pdf, .docx, .html, and .htm files.`);
}

// The lines for one file, without the limits.
function fileLines(path: string, r: Report): string[] {
  const errors = r.findings.filter((f) => f.level === "error");
  const warnings = r.findings.filter((f) => f.level === "warning");
  return [
    `Accessibility check: ${path} (${r.kind}, ${r.summary})`,
    r.findings.length ? `${errors.length} errors, ${warnings.length} warnings:` : "No problems found.",
    ...errors.map((f) => `- ERROR: ${f.text}`),
    ...warnings.map((f) => `- WARNING: ${f.text}`),
    r.passed.length ? `Passed: ${r.passed.join("; ")}.` : "",
  ].filter(Boolean);
}

export function formatReport(path: string, r: Report): string {
  return [...fileLines(path, r), LIMITS].join("\n");
}

// One file of an audit. The desktop app shows these in the audit card (details.files).
export interface Checked { path: string; kind?: string; summary?: string; findings: Finding[]; error?: string }

// Check all documents in a folder. The paths in the result are relative to cwd, if the folder is in cwd.
export async function auditFolder(cwd: string, dir: string): Promise<{ text: string; files: Checked[]; truncated: boolean }> {
  const found = findDocuments(dir);
  const truncated = found.length > MAX_FILES;
  const show = (p: string) => { const r = relative(cwd, p); return r.startsWith("..") || isAbsolute(r) ? p : r; };
  const files: Checked[] = [];
  const parts: string[] = [];
  for (const full of found.slice(0, MAX_FILES)) {
    const path = show(full);
    try {
      const r = await checkFile(full);
      files.push({ path, kind: r.kind, summary: r.summary, findings: r.findings });
      parts.push(fileLines(path, r).join("\n"));
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      files.push({ path, findings: [], error });
      parts.push(`Accessibility check: ${path}\nNot checked: ${error}`);
    }
  }
  const withErrors = files.filter((f) => f.findings.some((x) => x.level === "error")).length;
  const withWarnings = files.filter((f) => f.findings.length && !f.findings.some((x) => x.level === "error")).length;
  const failed = files.filter((f) => f.error).length;
  const head = files.length
    ? `Accessibility audit of ${show(dir)}: ${files.length} documents. ${withErrors} with errors, ${withWarnings} with warnings only, ` +
      `${files.length - withErrors - withWarnings - failed} with no problems, ${failed} not checked.` +
      (truncated ? ` The folder has more documents. Only the first ${MAX_FILES} were checked.` : "")
    : `Accessibility audit of ${show(dir)}: the folder has no .pdf, .docx, .html, or .htm files.`;
  return { text: [head, ...parts, files.length ? LIMITS : ""].filter(Boolean).join("\n\n"), files, truncated };
}

export function registerA11yCheck(pi: ExtensionAPI) {
  pi.registerTool({
    name: "a11y_check",
    label: "Accessibility check",
    description:
      "Check a .pdf, .docx, or .html file for common accessibility problems: tags, title, language, headings, alt text, " +
      "table headers, link text, fonts, and contrast. Gives errors, warnings, and what passed. " +
      `With a folder, it checks all of these files in the folder and its subfolders (at most ${MAX_FILES}).`,
    promptSnippet: "Check PDF, Word, and HTML files for accessibility problems",
    promptGuidelines: [
      "After you write a document for other people (pdf_write, docx_write, or an HTML page), run a11y_check on it. Fix the errors and the warnings, then run it again.",
    ],
    parameters: Type.Object({ path: Type.String({ description: "Path to the .pdf, .docx, .html, or .htm file, or to a folder" }) }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const full = fullPath(ctx.cwd, params.path);
      if (statSync(full).isDirectory()) {
        const audit = await auditFolder(ctx.cwd, full);
        return { content: [{ type: "text", text: audit.text }], details: { files: audit.files, truncated: audit.truncated } };
      }
      const report = await checkFile(full);
      const files: Checked[] = [{ path: params.path, kind: report.kind, summary: report.summary, findings: report.findings }];
      return { content: [{ type: "text", text: formatReport(params.path, report) }], details: { findings: report.findings, files, truncated: false } };
    },
  });
}
