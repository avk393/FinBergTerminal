import type { FrameworkSpec } from '../ingestion/types'
import type { StockContext, ResolvedData } from './types'

export const APPLICATION_SYSTEM = `You execute an analytical framework against a specific stock, using ONLY the provided data.
Follow the framework's method steps and interpretation rules. Where a data need was unmet,
do not fabricate it — state the gap and how it limits the read. Return a single JSON object,
no markdown fences, whose keys are EXACTLY the framework's output.fields. Be concrete and cite
the provided readings in your reasoning.`

export const JSON_RETRY_NUDGE =
  'Your previous response was not valid JSON, or its keys did not exactly match the ' +
  "framework's output.fields. Return ONLY a single JSON object with exactly those keys — " +
  'no preamble, no markdown fences.'

export function buildApplicationUser(
  ctx: StockContext,
  spec: FrameworkSpec,
  resolved: ResolvedData[],
  unmet: Array<{ kind: string; description: string; required: boolean }>,
): string {
  const stock = {
    ticker: ctx.ticker,
    name: ctx.name,
    exchange: ctx.exchange,
    industry_code: ctx.industryCode,
    industry_name: ctx.industryName,
  }
  return [
    `STOCK: ${JSON.stringify(stock)}`,
    '',
    `FRAMEWORK: ${JSON.stringify(spec)}`,
    '',
    `RESOLVED DATA: ${JSON.stringify(resolved)}`,
    '',
    `UNMET NEEDS: ${JSON.stringify(unmet)}`,
    '',
    `Return a JSON object with EXACTLY these keys: ${JSON.stringify(spec.output.fields)}.`,
  ].join('\n')
}
