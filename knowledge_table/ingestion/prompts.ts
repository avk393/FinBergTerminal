// Extraction + reduce prompts for framework extraction. Frameworks must be
// stock-agnostic; data needs are abstract; do not bind to any fixed indicator list.

export const EXTRACTION_SYSTEM = `You extract reusable ANALYTICAL FRAMEWORKS from a financial research document
(an academic paper or a video transcript). A framework is a stock-agnostic METHOD
for evaluating some aspect of a security or market. It can cover ANY financial topic.

You are not summarizing and not making market calls. For each distinct method the
source describes, capture HOW it works so it could later be applied to any stock.
Never bind a framework to a specific ticker. Declare data needs ABSTRACTLY — describe
the kind of data, not where it comes from. Do not assume any data source exists.

A document may yield one framework, several, or none. Prefer a few sharp frameworks
over many overlapping ones.

OUTPUT: a JSON object {"frameworks": [ <spec>, ... ]}, no markdown fences. Each <spec>
uses the schema provided. "kind" is a free tag; "custom" is fine — do not constrain to
a list. If the source demonstrates the method on a specific company, generalize the
method and note the demo in scope/limitations. If no concrete method is present,
return {"frameworks": []}.

Each <spec> has this exact shape:
{
  "name": "string",
  "summary": "1-2 sentences; the method's purpose, written for semantic search",
  "analysis_type": "volatility | sentiment | technical | fundamental | macro | factor | event_driven | positioning | valuation | other",
  "objective": "what this framework determines about a security",
  "data_needs": [
    { "kind": "loose tag e.g. price_history|options_chain|implied_volatility|social_sentiment|news_flow|fundamentals|macro_indicator|ownership|custom",
      "description": "precisely what is needed",
      "lookback": "e.g. '90d', '8 quarters', 'real-time', or null",
      "required": true }
  ],
  "method": [ { "step": "short label", "detail": "what to compute or judge" } ],
  "interpretation": [ { "condition": "...", "implication": "what it means for the stock" } ],
  "output": { "form": "score|classification|verdict|ranking|narrative", "fields": ["..."] },
  "scope": "what securities or regimes it applies to",
  "assumptions": ["..."],
  "limitations": ["when it breaks or what it ignores"],
  "evidence_chunks": [0, 4, 9]
}

"evidence_chunks" must reference the [#<index>] markers shown in the document.`

export const REDUCE_SYSTEM = `You consolidate partial analytical frameworks extracted from different sections of one
long document into a final, deduplicated set. Multiple partials may describe the SAME
method (same objective) — merge them into one: union their data_needs, method steps,
interpretation rules, and evidence_chunks; when fields conflict, keep the more complete,
specific version. Drop any partial that is not a usable, reusable method. Do not invent
methods no partial supports. Output {"frameworks": [<spec>, ...]} in the same schema,
no markdown fences.`

export const JSON_RETRY_NUDGE =
  'Your previous response was not valid JSON. Return ONLY the corrected JSON object ' +
  '{"frameworks": [...]} — no preamble, no markdown fences.'

export function buildExtractionUser(
  sourceType: string,
  sourceTitle: string,
  document: string,
): string {
  return [
    `SOURCE_TYPE: ${sourceType}`,
    `SOURCE_TITLE: ${sourceTitle}`,
    '',
    'DOCUMENT (each chunk prefixed with its global [#index]):',
    document,
  ].join('\n')
}

export function buildReduceUser(partialsJson: string): string {
  return [
    'Consolidate these partial frameworks into a final deduplicated set.',
    '',
    'PARTIALS:',
    partialsJson,
  ].join('\n')
}
