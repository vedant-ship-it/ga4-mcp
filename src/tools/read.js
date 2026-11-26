import { z } from 'zod';
import {
  runReport,
  runRealtimeReport,
  getMetadata,
  listAccountSummaries,
  runReportWithConversionFallback,
} from '../ga4-client.js';
import { config, resolveProperty, propertyLabel } from '../config.js';
import { reportToTable, totalsLine, text, guard } from '../format.js';

const propertyArg = z
  .string()
  .describe(
    'Which property to query: a division name from PROPERTIES (e.g. "center", ' +
      '"pvt") or a numeric GA4 property ID.'
  );

/**
 * GA4 accepts either YYYY-MM-DD or relative tokens like "28daysAgo",
 * "yesterday", "today". We expose both.
 */
const dateArgs = {
  start_date: z
    .string()
    .default('28daysAgo')
    .describe('Start of range: YYYY-MM-DD, or NdaysAgo / yesterday / today.'),
  end_date: z
    .string()
    .default('yesterday')
    .describe('End of range: YYYY-MM-DD, or NdaysAgo / yesterday / today.'),
};

function dateRanges({ start_date, end_date }) {
  return [{ startDate: start_date ?? '28daysAgo', endDate: end_date ?? 'yesterday' }];
}

function clampLimit(n) {
  return Math.min(n ?? config.defaultRowLimit, config.maxRowLimit);
}

/** Standard "top N by a metric" report. */
async function topReport({ pid, dimension, metrics, args, limit }) {
  return runReport(pid, {
    dateRanges: dateRanges(args),
    dimensions: [{ name: dimension }],
    metrics: metrics.map((name) => ({ name })),
    orderBys: [{ metric: { metricName: metrics[0] }, desc: true }],
    limit: clampLimit(limit),
  });
}

export function registerReadTools(server) {
  server.registerTool(
    'list_properties',
    {
      title: 'List GA4 properties',
      description:
        'List the configured division properties and every GA4 property the ' +
        'service account can actually reach. Use this first, and to diagnose ' +
        'access problems.',
      inputSchema: {},
    },
    guard(async () => {
      const configured = Object.entries(config.properties).map(
        ([name, id]) => `- **${name}** — ${id}`
      );

      let reachable = [];
      let adminNote = '';
      try {
        const summaries = await listAccountSummaries();
        for (const acc of summaries.accountSummaries ?? []) {
          for (const p of acc.propertySummaries ?? []) {
            reachable.push(
              `- ${p.displayName} — ${String(p.property).replace('properties/', '')} (account: ${acc.displayName})`
            );
          }
        }
      } catch (err) {
        adminNote =
          `\n\n_Could not list properties via the Admin API: ${err.message}_` +
          '\n_This does not stop reporting from working on configured properties._';
      }

      return text(
        [
          `**Service account:** ${config.clientEmail}`,
          '',
          '**Configured divisions**',
          configured.length ? configured.join('\n') : '_none configured in PROPERTIES_',
          '',
          '**Properties the service account can reach**',
          reachable.length ? reachable.join('\n') : '_none visible_',
          adminNote,
        ].join('\n')
      );
    })
  );

  server.registerTool(
    'get_traffic_overview',
    {
      title: 'Traffic overview',
      description:
        'Headline numbers for a property and date range — users, sessions, ' +
        'new users, engagement rate, average session duration, and key events.',
      inputSchema: { property: propertyArg, ...dateArgs },
    },
    guard(async (args) => {
      const pid = resolveProperty(args.property);

      const { report, metricUsed } = await runReportWithConversionFallback(
        pid,
        { dateRanges: dateRanges(args) },
        [
          'activeUsers',
          'newUsers',
          'sessions',
          'screenPageViews',
          'engagementRate',
          'averageSessionDuration',
          'eventCount',
          '__CONVERSION__',
        ]
      );

      return text(
        `**${propertyLabel(pid)}** (${pid}) — ${args.start_date} to ${args.end_date}\n\n` +
          reportToTable(report) +
          `\n\n_Conversion metric used: \`${metricUsed}\`._`
      );
    })
  );

  server.registerTool(
    'get_traffic_sources',
    {
      title: 'Traffic sources',
      description:
        'Sessions and users broken down by source/medium, sorted by sessions. ' +
        'Use this to see which channels actually bring traffic.',
      inputSchema: {
        property: propertyArg,
        ...dateArgs,
        breakdown: z
          .enum(['sourceMedium', 'channelGroup', 'campaign', 'source'])
          .default('sourceMedium')
          .optional()
          .describe('How to group traffic.'),
        limit: z.number().int().min(1).max(1000).default(20).optional(),
      },
    },
    guard(async (args) => {
      const pid = resolveProperty(args.property);
      const dimensionMap = {
        sourceMedium: 'sessionSourceMedium',
        channelGroup: 'sessionDefaultChannelGroup',
        campaign: 'sessionCampaignName',
        source: 'sessionSource',
      };
      const dimension = dimensionMap[args.breakdown ?? 'sourceMedium'];

      const report = await topReport({
        pid,
        dimension,
        metrics: ['sessions', 'activeUsers', 'engagementRate'],
        args,
        limit: args.limit ?? 20,
      });

      return text(
        `**${propertyLabel(pid)}** — traffic by ${dimension}\n\n${reportToTable(report)}${totalsLine(report)}`
      );
    })
  );

  server.registerTool(
    'get_top_pages',
    {
      title: 'Top pages',
      description:
        'Most-viewed pages, or top landing pages, with views and engagement.',
      inputSchema: {
        property: propertyArg,
        ...dateArgs,
        mode: z
          .enum(['pageviews', 'landing'])
          .default('pageviews')
          .optional()
          .describe('"pageviews" for all pages, "landing" for entry pages only.'),
        limit: z.number().int().min(1).max(1000).default(20).optional(),
      },
    },
    guard(async (args) => {
      const pid = resolveProperty(args.property);
      const landing = args.mode === 'landing';

      const report = await topReport({
        pid,
        dimension: landing ? 'landingPagePlusQueryString' : 'pagePathPlusQueryString',
        metrics: landing
          ? ['sessions', 'activeUsers', 'engagementRate']
          : ['screenPageViews', 'activeUsers', 'averageSessionDuration'],
        args,
        limit: args.limit ?? 20,
      });

      return text(
        `**${propertyLabel(pid)}** — ${landing ? 'landing pages' : 'top pages'}\n\n${reportToTable(report)}`
      );
    })
  );

  server.registerTool(
    'get_events',
    {
      title: 'Event report',
      description:
        'Events fired on the property, by count. Use this to find form ' +
        'submissions, clicks, and other tracked actions.',
      inputSchema: {
        property: propertyArg,
        ...dateArgs,
        limit: z.number().int().min(1).max(1000).default(30).optional(),
      },
    },
    guard(async (args) => {
      const pid = resolveProperty(args.property);
      const report = await topReport({
        pid,
        dimension: 'eventName',
        metrics: ['eventCount', 'activeUsers'],
        args,
        limit: args.limit ?? 30,
      });
      return text(`**${propertyLabel(pid)}** — events\n\n${reportToTable(report)}`);
    })
  );

  server.registerTool(
    'get_conversions',
    {
      title: 'Conversions / key events',
      description:
        'Key events (formerly conversions) by event name, with the source that ' +
        'drove them. This is the closest GA4 gets to a lead report.',
      inputSchema: {
        property: propertyArg,
        ...dateArgs,
        by: z
          .enum(['event', 'source'])
          .default('event')
          .optional()
          .describe('Group by event name, or by the traffic source that converted.'),
        limit: z.number().int().min(1).max(1000).default(25).optional(),
      },
    },
    guard(async (args) => {
      const pid = resolveProperty(args.property);
      const dimension =
        args.by === 'source' ? 'sessionSourceMedium' : 'eventName';

      const { report, metricUsed } = await runReportWithConversionFallback(
        pid,
        {
          dateRanges: dateRanges(args),
          dimensions: [{ name: dimension }],
          limit: clampLimit(args.limit ?? 25),
        },
        ['__CONVERSION__', 'sessions']
      );

      return text(
        `**${propertyLabel(pid)}** — conversions by ${dimension}\n\n` +
          reportToTable(report) +
          `\n\n_Metric used: \`${metricUsed}\`._`
      );
    })
  );

  server.registerTool(
    'get_breakdown',
    {
      title: 'Device / geo / landing breakdown',
      description:
        'Sessions and users split by device, country, city, browser or ' +
        'operating system.',
      inputSchema: {
        property: propertyArg,
        ...dateArgs,
        dimension: z
          .enum(['device', 'country', 'city', 'browser', 'os', 'language'])
          .describe('What to break traffic down by.'),
        limit: z.number().int().min(1).max(1000).default(20).optional(),
      },
    },
    guard(async (args) => {
      const pid = resolveProperty(args.property);
      const map = {
        device: 'deviceCategory',
        country: 'country',
        city: 'city',
        browser: 'browser',
        os: 'operatingSystem',
        language: 'language',
      };

      const report = await topReport({
        pid,
        dimension: map[args.dimension],
        metrics: ['sessions', 'activeUsers', 'engagementRate'],
        args,
        limit: args.limit ?? 20,
      });

      return text(
        `**${propertyLabel(pid)}** — by ${map[args.dimension]}\n\n${reportToTable(report)}`
      );
    })
  );

  server.registerTool(
    'get_realtime',
    {
      title: 'Realtime users',
      description:
        'Active users in the last 30 minutes, optionally broken down. Useful ' +
        'for checking whether tracking is firing at all.',
      inputSchema: {
        property: propertyArg,
        dimension: z
          .enum(['none', 'page', 'country', 'device', 'source'])
          .default('none')
          .optional(),
      },
    },
    guard(async (args) => {
      const pid = resolveProperty(args.property);
      const map = {
        page: 'unifiedScreenName',
        country: 'country',
        device: 'deviceCategory',
        source: 'audienceName',
      };
      const dim = args.dimension && args.dimension !== 'none' ? map[args.dimension] : null;

      const report = await runRealtimeReport(pid, {
        metrics: [{ name: 'activeUsers' }],
        ...(dim ? { dimensions: [{ name: dim }] } : {}),
        limit: 25,
      });

      return text(
        `**${propertyLabel(pid)}** — active users, last 30 minutes\n\n${reportToTable(report)}`
      );
    })
  );

  server.registerTool(
    'run_report',
    {
      title: 'Run a custom GA4 report',
      description:
        'Run an arbitrary GA4 Data API report with your own dimensions and ' +
        'metrics. Use this when no purpose-built tool fits. Call ' +
        'list_dimensions_and_metrics first if unsure of valid names.',
      inputSchema: {
        property: propertyArg,
        ...dateArgs,
        dimensions: z
          .array(z.string())
          .max(9)
          .optional()
          .describe('GA4 dimension API names, e.g. ["sessionSourceMedium","country"].'),
        metrics: z
          .array(z.string())
          .min(1)
          .max(10)
          .describe('GA4 metric API names, e.g. ["sessions","activeUsers"].'),
        order_by_metric: z
          .string()
          .optional()
          .describe('Metric name to sort by, descending.'),
        dimension_filter: z
          .object({
            dimension: z.string(),
            match: z.enum(['EXACT', 'CONTAINS', 'BEGINS_WITH', 'ENDS_WITH']).default('CONTAINS'),
            value: z.string(),
          })
          .optional()
          .describe('Optional single-dimension filter.'),
        limit: z.number().int().min(1).max(1000).optional(),
      },
    },
    guard(async (args) => {
      const pid = resolveProperty(args.property);

      const body = {
        dateRanges: dateRanges(args),
        metrics: args.metrics.map((name) => ({ name })),
        limit: clampLimit(args.limit),
      };
      if (args.dimensions?.length) {
        body.dimensions = args.dimensions.map((name) => ({ name }));
      }
      if (args.order_by_metric) {
        body.orderBys = [{ metric: { metricName: args.order_by_metric }, desc: true }];
      }
      if (args.dimension_filter) {
        body.dimensionFilter = {
          filter: {
            fieldName: args.dimension_filter.dimension,
            stringFilter: {
              matchType: args.dimension_filter.match ?? 'CONTAINS',
              value: args.dimension_filter.value,
              caseSensitive: false,
            },
          },
        };
      }

      const report = await runReport(pid, body);
      return text(
        `**${propertyLabel(pid)}** — custom report\n\n${reportToTable(report)}${totalsLine(report)}`
      );
    })
  );

  server.registerTool(
    'list_dimensions_and_metrics',
    {
      title: 'List available dimensions and metrics',
      description:
        'Every dimension and metric this property supports, including custom ' +
        'ones. Use before run_report when you need an exact API name.',
      inputSchema: {
        property: propertyArg,
        filter: z
          .string()
          .optional()
          .describe('Only show names or descriptions containing this text.'),
      },
    },
    guard(async (args) => {
      const pid = resolveProperty(args.property);
      const meta = await getMetadata(pid);
      const needle = (args.filter ?? '').toLowerCase();

      const match = (x) =>
        !needle ||
        x.apiName?.toLowerCase().includes(needle) ||
        x.uiName?.toLowerCase().includes(needle) ||
        x.description?.toLowerCase().includes(needle);

      const dims = (meta.dimensions ?? [])
        .filter(match)
        .map((d) => `- \`${d.apiName}\` — ${d.uiName}`);
      const mets = (meta.metrics ?? [])
        .filter(match)
        .map((m) => `- \`${m.apiName}\` — ${m.uiName}`);

      const cap = (arr, n = 80) =>
        arr.length > n ? [...arr.slice(0, n), `_…and ${arr.length - n} more_`] : arr;

      return text(
        [
          `**${propertyLabel(pid)}** — available fields` +
            (needle ? ` matching "${args.filter}"` : ''),
          '',
          `**Dimensions (${dims.length})**`,
          cap(dims).join('\n') || '_none_',
          '',
          `**Metrics (${mets.length})**`,
          cap(mets).join('\n') || '_none_',
        ].join('\n')
      );
    })
  );
}
