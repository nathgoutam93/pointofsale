/**
 * GSTR-1 as the CSV files the GST Offline Tool imports, one per section (b2b, b2cl, b2cs, cdnr,
 * cdnur, exemp, hsn(b2b), hsn(b2c), docs), made from the portal JSON buildGstr1 returns, so
 * both always agree. Each file has the column headings of the Offline Tool's Excel template.
 *
 * The Offline Tool writes the tax amounts itself from the rate and taxable value, so the CSVs
 * carry taxable values only (the HSN files carry the tax too). Dates are dd-Mmm-yyyy, place of
 * supply "29-Karnataka", units "NOS-NUMBERS", as the tool's lists spell them.
 */

import { GST_UQCS } from '@pos/contracts';
import { csvField } from '../exports/registers';
import type { buildGstr1 } from './gstr1';

type Json = ReturnType<typeof buildGstr1>['json'];
type Item = { itm_det: { rt: number; txval: number; csamt?: number } };

/** State names as the Offline Tool's place-of-supply list spells them (it differs from the official names in places). */
const TOOL_STATES: Record<string, string> = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana',
  '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh',
  '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal',
  '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat',
  '26': 'Dadra & Nagar Haveli & Daman & Diu', '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshdweep',
  '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman & Nicobar Islands', '36': 'Telangana',
  '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory'
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const uqcNames = new Map(GST_UQCS.map((uqc) => [uqc.code, uqc.name.toUpperCase()]));

export const offlinePlace = (code: string) => (TOOL_STATES[code] ? `${code}-${TOOL_STATES[code]}` : code);
/** "05-07-2025" (the JSON's date) as "05-Jul-2025". */
export const offlineDate = (ddmmyyyy: string) => {
  const [day, month, year] = ddmmyyyy.split('-');
  return `${day}-${MONTHS[Number(month) - 1]}-${year}`;
};
export const offlineUqc = (code: string) => (uqcNames.has(code) ? `${code}-${uqcNames.get(code)}` : code);
const money = (value: number) => value.toFixed(2);

/** One row per rate of a document: its fields, then rate, taxable value and cess. */
const perRate = (head: (string | number)[], items: Item[], tail: (string | number)[] = []) =>
  items.map((item) => [...head, item.itm_det.rt, money(item.itm_det.txval), money(item.itm_det.csamt ?? 0), ...tail]);

const NIL_ROWS: Record<string, string> = {
  INTRB2B: 'Inter-State supplies to registered persons',
  INTRAB2B: 'Intra-State supplies to registered persons',
  INTRB2C: 'Inter-State supplies to unregistered persons',
  INTRAB2C: 'Intra-State supplies to unregistered persons'
};

export type OfflineFile = { name: string; rows: number; csv: string };

/** The sections that have rows, each as a CSV file (BOM, CRLF), named as the Offline Tool's sheets. */
export function gstr1OfflineCsvs(json: Json): OfflineFile[] {
  const files: Array<{ name: string; headers: string[]; rows: (string | number)[][] }> = [];

  files.push({
    name: 'b2b',
    headers: ['GSTIN/UIN of Recipient', 'Receiver Name', 'Invoice Number', 'Invoice date', 'Invoice Value', 'Place Of Supply', 'Reverse Charge', 'Applicable % of Tax Rate', 'Invoice Type', 'E-Commerce GSTIN', 'Rate', 'Taxable Value', 'Cess Amount'],
    rows: (json.b2b ?? []).flatMap(({ ctin, inv }) =>
      inv.flatMap((invoice) => perRate([ctin, '', invoice.inum, offlineDate(invoice.idt), money(invoice.val), offlinePlace(invoice.pos), invoice.rchrg, '', 'Regular B2B', ''], invoice.itms))
    )
  });
  files.push({
    name: 'b2cl',
    headers: ['Invoice Number', 'Invoice date', 'Invoice Value', 'Place Of Supply', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount', 'E-Commerce GSTIN'],
    rows: (json.b2cl ?? []).flatMap(({ pos, inv }) =>
      inv.flatMap((invoice) => perRate([invoice.inum, offlineDate(invoice.idt), money(invoice.val), offlinePlace(pos), ''], invoice.itms, ['']))
    )
  });
  files.push({
    name: 'b2cs',
    headers: ['Type', 'Place Of Supply', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount', 'E-Commerce GSTIN'],
    rows: (json.b2cs ?? []).map((row) => ['OE', offlinePlace(row.pos), '', row.rt, money(row.txval), money(row.csamt), ''])
  });
  files.push({
    name: 'cdnr',
    headers: ['GSTIN/UIN of Recipient', 'Receiver Name', 'Note Number', 'Note Date', 'Note Type', 'Place Of Supply', 'Reverse Charge', 'Note Supply Type', 'Note Value', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount'],
    rows: (json.cdnr ?? []).flatMap(({ ctin, nt }) =>
      nt.flatMap((note) => perRate([ctin, '', note.nt_num, offlineDate(note.nt_dt), note.ntty, offlinePlace(note.pos), note.rchrg, 'Regular B2B', money(note.val), ''], note.itms))
    )
  });
  files.push({
    name: 'cdnur',
    headers: ['UR Type', 'Note Number', 'Note Date', 'Note Type', 'Place Of Supply', 'Note Value', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount'],
    rows: (json.cdnur ?? []).flatMap((note) => perRate([note.typ, note.nt_num, offlineDate(note.nt_dt), note.ntty, offlinePlace(note.pos), money(note.val), ''], note.itms))
  });
  files.push({
    name: 'exemp',
    headers: ['Description', 'Nil Rated Supplies', 'Exempted(other than nil rated/non GST supply)', 'Non-GST Supplies'],
    rows: (json.nil?.inv ?? []).map((row) => [NIL_ROWS[row.sply_ty], money(row.nil_amt), money(row.expt_amt), money(row.ngsup_amt)])
  });
  const hsnHeaders = ['HSN', 'Description', 'UQC', 'Total Quantity', 'Total Value', 'Rate', 'Taxable Value', 'Integrated Tax Amount', 'Central Tax Amount', 'State/UT Tax Amount', 'Cess Amount'];
  type HsnJson = { hsn_sc: string; desc: string; uqc: string; qty: number; rt: number; txval: number; iamt: number; camt: number; samt: number; csamt: number };
  const hsnRows = (rows: HsnJson[] = []) =>
    rows.map((row) => [
      row.hsn_sc, row.desc, offlineUqc(row.uqc), row.qty, money(row.txval + row.iamt + row.camt + row.samt + row.csamt), row.rt,
      money(row.txval), money(row.iamt), money(row.camt), money(row.samt), money(row.csamt)
    ]);
  const hsn = json.hsn as { hsn_b2b?: HsnJson[]; hsn_b2c?: HsnJson[] } | undefined;
  files.push({ name: 'hsn(b2b)', headers: hsnHeaders, rows: hsnRows(hsn?.hsn_b2b) });
  files.push({ name: 'hsn(b2c)', headers: hsnHeaders, rows: hsnRows(hsn?.hsn_b2c) });
  files.push({
    name: 'docs',
    headers: ['Nature of Document', 'Sr. No. From', 'Sr. No. To', 'Total Number', 'Cancelled'],
    rows: (json.doc_issue?.doc_det ?? []).flatMap((group) => group.docs.map((doc) => [group.doc_typ, doc.from, doc.to, doc.totnum, doc.cancel]))
  });

  return files
    .filter((file) => file.rows.length > 0)
    .map((file) => ({
      name: `${file.name}.csv`,
      rows: file.rows.length,
      csv: '\uFEFF' + [file.headers, ...file.rows].map((row) => row.map((cell) => csvField(cell)).join(',')).join('\r\n') + '\r\n'
    }));
}
