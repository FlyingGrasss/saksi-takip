import {
  istanbulWallClock,
  limitText,
  periodText,
  type Cell,
  type Report,
  type SectionData,
  type SectionInfo,
} from "./table";
import { zip } from "./zip";

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELATIONS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";
const TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml";

/** Positions in cellXfs below. */
const STYLE = { header: 1, time: 2, day: 3 } as const;

const STYLES = `${XML}<styleSheet xmlns="${MAIN}"><numFmts count="2"><numFmt numFmtId="164" formatCode="dd\\.mm\\.yyyy\\ hh:mm:ss"/><numFmt numFmtId="165" formatCode="dd\\.mm\\.yyyy"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/** XML 1.0 has no place for these, not even escaped; Excel refuses the whole file. */
const FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|\p{Surrogate}/gu;

function xmlText(value: string): string {
  return (
    value
      .replace(FORBIDDEN, "")
      // Excel reads _x0041_ in a text as the character "A".
      .replace(/_(?=x[0-9a-f]{4}_)/gi, "_x005F_")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
  );
}

/** Days since 30 December 1899, the way Excel stores a date. */
const serial = (wallClock: string) => Date.parse(`${wallClock}Z`) / 86_400_000 + 25_569;

function columnName(index: number): string {
  const letter = String.fromCharCode(65 + (index % 26));
  return index < 26 ? letter : columnName(Math.floor(index / 26) - 1) + letter;
}

/** Text is always an inline string and never a formula, whatever it starts with. */
function cellXml(cell: Cell, ref: string, header = false): string {
  if (cell === null) return "";
  if (typeof cell === "string") {
    const style = header ? ` s="${STYLE.header}"` : "";
    return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${xmlText(cell)}</t></is></c>`;
  }
  if (typeof cell === "number") return Number.isFinite(cell) ? `<c r="${ref}"><v>${cell}</v></c>` : "";
  return "time" in cell
    ? `<c r="${ref}" s="${STYLE.time}"><v>${serial(istanbulWallClock(cell.time))}</v></c>`
    : `<c r="${ref}" s="${STYLE.day}"><v>${serial(`${cell.day}T00:00:00`)}</v></c>`;
}

type Sheet = { name: string; columns: string[]; rows: Cell[][] };

const widthOf = (cell: Cell) =>
  cell === null ? 0 : typeof cell === "object" ? 19 : String(cell).length + 2;

function sheetXml({ columns, rows }: Sheet): string {
  const widths = columns.map((title, column) =>
    Math.min(60, rows.reduce((max, row) => Math.max(max, widthOf(row[column])), title.length + 4)),
  );
  const cols = widths.map(
    (width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`,
  );
  const lines = [columns, ...rows].map((row, index) => {
    const cells = row.map((cell, column) =>
      cellXml(cell, `${columnName(column)}${index + 1}`, index === 0),
    );
    return `<row r="${index + 1}">${cells.join("")}</row>`;
  });
  return `${XML}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${cols.join("")}</cols><sheetData>${lines.join("")}</sheetData></worksheet>`;
}

/** Excel allows 31 characters and none of these signs in a sheet name. */
const sheetName = (title: string) => title.replace(/[[\]:*?/\\]/g, " ").slice(0, 31);

export function buildWorkbook(sheets: Sheet[]): Buffer<ArrayBuffer> {
  const numbered = sheets.map((sheet, index) => ({ ...sheet, id: index + 1 }));
  return zip([
    {
      name: "[Content_Types].xml",
      content: `${XML}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/>${numbered.map(({ id }) => `<Override PartName="/xl/worksheets/sheet${id}.xml" ContentType="${TYPE}.worksheet+xml"/>`).join("")}</Types>`,
    },
    {
      name: "_rels/.rels",
      content: `${XML}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${RELATIONS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: "xl/workbook.xml",
      content: `${XML}<workbook xmlns="${MAIN}" xmlns:r="${RELATIONS}"><sheets>${numbered.map(({ id, name }) => `<sheet name="${xmlText(sheetName(name))}" sheetId="${id}" r:id="rId${id}"/>`).join("")}</sheets></workbook>`,
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      content: `${XML}<Relationships xmlns="${PACKAGE}/relationships">${numbered.map(({ id }) => `<Relationship Id="rId${id}" Type="${RELATIONS}/worksheet" Target="worksheets/sheet${id}.xml"/>`).join("")}<Relationship Id="rId${numbered.length + 1}" Type="${RELATIONS}/styles" Target="styles.xml"/></Relationships>`,
    },
    { name: "xl/styles.xml", content: STYLES },
    ...numbered.map((sheet) => ({
      name: `xl/worksheets/sheet${sheet.id}.xml`,
      content: sheetXml(sheet),
    })),
  ]);
}

/** Needs every section: a workbook with an unread part would look complete. */
export function encodeReportXlsx(
  report: Omit<Report, "sections"> & { sections: (SectionInfo & { data: SectionData })[] },
): Buffer<ArrayBuffer> {
  const { period, createdAt, sections } = report;
  const summary: Cell[][] = [
    ["Rapor", null, period.kind === "week" ? "Haftalık" : "Günlük", null],
    ["Dönem", null, periodText(period), null],
    ["Durum", null, period.finished ? "Tamamlandı" : "Dönem henüz bitmedi", null],
    ["Oluşturma zamanı (İstanbul)", null, { time: createdAt }, null],
    ...sections.map(({ title, source, note, data }): Cell[] => [
      title,
      source,
      data.rows.length,
      [data.limit ? limitText(data.limit) : null, note].filter(Boolean).join(" ") || null,
    ]),
  ];
  return buildWorkbook([
    { name: "Özet", columns: ["Bölüm", "Kaynak", "Değer / satır sayısı", "Açıklama"], rows: summary },
    ...sections.map(({ title, source, columns, data }) => ({
      name: title,
      columns: ["Kaynak", ...columns],
      rows: data.rows.map((row): Cell[] => [source, ...row]),
    })),
  ]);
}
