# Portfolio — Robinhood-style dashboard (Next.js + Alpaca)

A next-gen portfolio dashboard styled after Robinhood, built AI features and functionality to adapt to your trading views

## Quick start

```bash
npm install
npm run dev        # runs entirely on mock data
# open http://localhost:3000
```

## Overview
This AI-native dashboard is built to fit your long-term trading style and strategies. Customize it with your own market direction theories, specific academic papers or youtube video strategies, and correlate stocks to macroeconomic indicators that you find relevant. Below is a 

### Main Dashboard
![alt text] (https://github.com/avk393/FinTerm/blob/main/images/main_dashboard.png)

### Macro Economic Indicators
Many stocks in the S&P500 can be heavily tied to macro economic trends. Industrial manufacturing, real estate, automotive, travel, retail, etc. can all be found to have heavy correlations with certain macro economic conditions. However, it can take a lot of time and research to know which indicators correlate to which industry and how each one is trending. The macro economic indicator module can help investors see which macro conditions correlate strongest with the selected stock and also see which direction those indicators are shifting towards. 

![alt text] (https://github.com/avk393/FinTerm/blob/main/images/macro_indicators.png)
![alt text] (https://github.com/avk393/FinTerm/blob/main/images/macro_correlation.png)

Currently there is a previously stored set of macro economic conditions and their data, but future implementation features will allow users to add their own correlation data. 

### Built to your trading strategies
Often times, traders have specific theories that translate to markets. For example, I know most companies that have strong government relations with either government contracts or government investment have a good chance at succeeding long-term. I have built a feature that can extrapolate these theories onto any stock to see if a company fits your strategy. All you need to do is type in your theory, and 

![alt text] (https://github.com/avk393/FinTerm/blob/main/images/knowledge_base_signals.png)

### Frameworks
I have spent lots of time watching financial youtube videos or reading papers, and always ultimately decided they are too technical for me to try. However, imagine if you could simply tell an application to convert that paper or video into a framework and see if the strategy really works. This is exactly what I have done for this application. Enter the link to the youtube video or paper like below. 

![alt text] (https://github.com/avk393/FinTerm/blob/main/images/technical_lessons.png)

Then watch the application ingest it, create the framework the video or paper presents, and apply it to the stock. **Work in progress to make data presentable** 

![alt text] (https://github.com/avk393/FinTerm/blob/main/images/frameworks.png)


## Setup
To connect app to backend data sources, export the following variables to your environment:
ALPACA_ENDPOINT
ALPACA_DATA_BASE_URL
ALPACA_PAPER_KEY
ALPACA_SECRET_KEY
ANTHROPIC_API_KEY
NEON_DATABASE_URL
FRED_API_KEY
VOYAGE_API_KEY

Use the tables_schema.html to setup your own DB, and run the python files in macro_table to populate your tables.


Set `USE_MOCK_DATA=true` to force mock data even when keys are present.

## How it's wired
```
Browser (client components)
  └─ hooks/usePortfolio.ts        fetches from /api/* on the same origin
        └─ app/api/*/route.ts     server-only route handlers
              └─ lib/alpaca.ts    talks to Alpaca; secrets never reach the client
                    └─ lib/mock.ts  fallback when keys are missing / USE_MOCK_DATA
```

Your API keys should be exported as environment variables — the browser only ever calls your own
`/api/*` routes, never Alpaca directly. That's the reason for the route-handler
layer rather than calling Alpaca from the client.

### Alpaca endpoints used (`lib/alpaca.ts`)

| Feature            | Endpoint                                   |
| ------------------ | ------------------------------------------ |
| Account value / buying power | `GET /v2/account`                |
| Holdings           | `GET /v2/positions`                        |
| Equity curve (chart) | `GET /v2/account/portfolio/history`      |
| Watchlist prices / sparklines | `GET /v2/stocks/bars` (+ `/bars/latest`) |

The UI time ranges (`1D`/`1W`/`1M`/`3M`/`YTD`/`1Y`/`ALL`) map to Alpaca's
`period` + `timeframe` parameters in `rangeParams()`.

## Customizing
- **DB schema:** tables_schema.html
- **Colors / theme:** `tailwind.config.ts` under `colors.rh`.
- **Default watchlist symbols:** `DEFAULT` array in `app/api/watchlist/route.ts`.
- **Font:** swap the `DM_Sans` import in `app/layout.tsx`.
