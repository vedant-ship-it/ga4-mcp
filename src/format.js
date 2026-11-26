import { config } from './config.js';

/**
 * GA4 returns dimensionHeaders / metricHeaders plus rows of positional values.
 * Flatten that into a markdown table.
 */
export function reportToTable(report, { maxRows = 200 } = {}) {
  const dimHeaders = (report.dimensionHeaders ?? []).map((h) => h.name);
  const metHeaders = (report.metricHeaders ?? []).map((h) => h.name);
  const cols = [...dimHeaders, ...metHeaders];

  const rows = report.rows ?? [];
  if (!rows.length) return '_No rows returned for this query._';

  const shown = rows.slice(0, maxRows).map((r) => [
    ...(r.dimensionValues ?? []).map((v) => v.value),
    ...(r.metricValues ?? []).map((v) => v.value),
  ]);

  const header = `| ${cols.join(' | ')} |`;
  const divider = `| ${cols.map(() => '---').join(' | ')} |`;
  const body = shown.map((r) => `| ${r.map(fmtCell).join(' | ')} |`).join('\n');

  const totalRows = report.rowCount ?? rows.length;
  const note =
    rows.length > maxRows
      ? `\n\n_Showing ${maxRows} of ${totalRows} rows._`
      : `\n\n_${rows.length} row(s) of ${totalRows} total._`;

  const sampling = report.metadata?.dataLossFromOtherRow
    ? '\n\n⚠️ Some rows were grouped into "(other)" — the cardinality limit was hit.'
    : '';

  return `${header}\n${divider}\n${body}${note}${sampling}`;
}

function fmtCell(v) {
  if (v === null || v === undefined || v === '') return '—';
  const n = Number(v);
  if (!Number.isNaN(n) && v !== '') {
    if (Number.isInteger(n)) return String(n);
    return n.toFixed(2);
  }
  return String(v).replace(/\|/g, '\\|').slice(0, 120);
}

/** Totals row, when the report asked for one. */
export function totalsLine(report) {
  const totals = report.totals?.[0];
  if (!totals) return '';
  const metHeaders = (report.metricHeaders ?? []).map((h) => h.name);
  const parts = (totals.metricValues ?? []).map(
    (v, i) => `${metHeaders[i]}: ${fmtCell(v.value)}`
  );
  return parts.length ? `\n**Totals** — ${parts.join(' · ')}` : '';
}

export function text(s) {
  return { content: [{ type: 'text', text: s }] };
}

export function errorText(s) {
  return { content: [{ type: 'text', text: s }], isError: true };
}

/** Wrap a handler so thrown errors return as readable tool errors. */
export function guard(fn) {
  return async (args, extra) => {
    try {
      return await fn(args, extra);
    } catch (err) {
      if (config.debug) console.error(err);
      return errorText(`Error: ${err.message}`);
    }
  };
}
