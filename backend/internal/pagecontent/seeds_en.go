package pagecontent

// SeedsEN provides English content for all public CMS pages without requiring
// schema migrations on the admin-managed Indonesian database tables.
func SeedsEN() []Seed {
	return []Seed{featuresEN(), pricingEN(), aboutEN(), helpEN(), legalEN()}
}

// SeedENBySlug looks up the English seed for a public page slug.
func SeedENBySlug(slug string) (Seed, bool) {
	for _, s := range SeedsEN() {
		if s.Slug == slug {
			return s, true
		}
	}
	return Seed{}, false
}

// DefaultFAQsEN provides the English FAQ catalog served when ?lang=en is requested.
func DefaultFAQsEN() []FaqSeed {
	return []FaqSeed{
		{
			Category: "General",
			Question: "What is Imaginary Liquidity?",
			AnswerMD: "Imaginary Liquidity is an automated trading analysis and execution platform. It scans multi-timeframe market structure, publishes setups with explicit Entry, Stop Loss, and Take Profit levels, and executes orders directly on your connected broker account according to your risk rules.",
		},
		{
			Category: "General",
			Question: "Does Imaginary Liquidity hold or manage my funds?",
			AnswerMD: "No. Your funds remain 100% in your own broker account under your name. We do not receive deposits, withdraw funds, or manage client capital.",
		},
		{
			Category: "Strategy & Signals",
			Question: "How do ILA 2.0 and ILA 3.0 work?",
			AnswerMD: "ILA 2.0 tracks Time Cycles, higher-timeframe (HTF) liquidity sweeps, and closed-candle CISD confirmation on the lower timeframe (LTF). ILA 3.0 expands this framework into Nested Multi-Timeframe and Quarterly Theory models with Standard Deviation expansion targets.",
		},
		{
			Category: "Strategy & Signals",
			Question: "Why are there days with no signals?",
			AnswerMD: "Signals are published only when every structural condition is confirmed on candle close. Waiting out choppy or invalid markets is intentional to avoid low-quality entries.",
		},
		{
			Category: "Broker & Connector",
			Question: "How do I connect my MetaTrader 5 account?",
			AnswerMD: "You can connect your MT5 account through our Local Connector, available as an MT5 Expert Advisor (EA), a Windows Desktop app with automatic EA sync, or an Android app. Supported API brokers can also be linked directly from the Broker Accounts page.",
		},
		{
			Category: "Broker & Connector",
			Question: "How do Auto Break Even and Trailing SL work?",
			AnswerMD: "Both can be enabled per broker account. RR progression is measured from the signal's CISD structure, while the Break Even price always anchors to your broker's actual fill price.",
		},
		{
			Category: "Broker & Connector",
			Question: "Why did a valid signal not execute on my account?",
			AnswerMD: "A signal is skipped if your daily trade quota is reached, your daily loss limit is triggered, an open position already exists on the same pair and cycle, the trading session is disabled, or your local connector is offline. Every skip reason is logged in your Execution Journal.",
		},
		{
			Category: "Billing",
			Question: "Is there a free plan before subscribing?",
			AnswerMD: "Yes. The Free plan has no time limit so you can monitor the live signal radar and review daily setups before upgrading to automated execution.",
		},
		{
			Category: "Billing",
			Question: "What is the refund policy?",
			AnswerMD: "Refunds apply strictly to technical issues caused by our platform, such as a broker connection failure due to a platform error before any execution occurs, or verified platform downtime exceeding 48 consecutive hours. Trading losses and connected accounts that have already executed orders are non-refundable.",
		},
		{
			Category: "Security",
			Question: "Is my broker account safe when connected?",
			AnswerMD: "Broker credentials are encrypted at rest and never displayed again after saving. You can enable two-factor authentication (2FA), pause execution, or disconnect any broker account immediately from your dashboard.",
		},
	}
}

func featuresEN() Seed {
	return Seed{
		Slug:            "fitur",
		Eyebrow:         "Platform Features",
		Title:           "Trade your plan, not your screen",
		Lead:            "Let the system scan the market for valid setups and execute directly on your MT5 account, complete with Entry, SL, TP, and automated position protection.",
		MetaTitle:       "Features | Imaginary Liquidity",
		MetaDescription: "Automated trading platform with multi-timeframe signal radar, MT5 EA connector, Auto Break Even, Trailing SL, and execution journaling.",
		Sections: []Section{
			{
				Key:   "alur",
				Kind:  KindSteps,
				Title: "From signal to execution",
				Lead:  "The entire pipeline executes within seconds of a confirmed candle close.",
				Items: []Item{
					{
						Label: "Continuous market scan",
						Value: "The engine monitors Forex, Gold, Indices, and Crypto across active sessions to detect higher-timeframe (HTF) liquidity sweeps.",
					},
					{
						Label: "Closed-candle confirmation",
						Value: "Entries trigger only after lower-timeframe (LTF) CISD structure closes cleanly, publishing exact Entry, SL, TP, and RR levels.",
					},
					{
						Label: "Direct broker execution",
						Value: "Your connected MT5 EA, Desktop Connector, Android app, or broker API receives the order and sizes the lot to your risk percentage.",
					},
					{
						Label: "Automated protection & logging",
						Value: "Auto Break Even and Trailing SL manage the open position while every fill, slippage delta, and outcome is logged in your journal.",
					},
				},
			},
			{
				Key:   "kemampuan",
				Kind:  KindFeatures,
				Title: "Core platform capabilities",
				Lead:  "Everything you need for fast execution, strict risk boundaries, and objective performance review.",
				Items: []Item{
					{
						Label: "Multi-Timeframe Radar (Micro to Monthly)",
						Value: "Track setups from M15/M1 scalping and H1/M5 or H4/M15 intraday to D1/H1 and Weekly/H4 swing cycles in one structured radar.",
						Icon:  "layers",
					},
					{
						Label: "Local Connectors (MT5 EA, Desktop & Android)",
						Value: "Link your MetaTrader 5 terminal via our precompiled EA, Windows Desktop app with automatic updates, or Android connector.",
						Icon:  "plug",
					},
					{
						Label: "Auto Break Even & Trailing SL",
						Value: "Protect open trades automatically at key RR milestones, anchored to your actual broker fill price without staring at charts.",
						Icon:  "shield",
					},
					{
						Label: "Per-Account Risk & Session Controls",
						Value: "Configure risk percentage per trade, daily trade caps, daily loss limits, active sessions, and Manual or Auto mode independently per account.",
						Icon:  "sliders",
					},
					{
						Label: "Execution Journal & Price Chart",
						Value: "Audit every executed order alongside Signal vs Fill markers, RR results, and unexecuted signals with full price-action snapshots.",
						Icon:  "chart",
					},
					{
						Label: "Instant Telegram Alerts",
						Value: "Receive real-time signal notifications, execution confirmations, and manual approval buttons straight in Telegram.",
						Icon:  "bell",
					},
				},
			},
			{
				Key:   "pengaman",
				Kind:  KindProse,
				Title: "Full control over your account",
				Lead:  "Automation runs strictly within the guardrails you configure.",
				Body: `Each connected broker account operates under independent rules. The platform prevents duplicate entries on the same pair and cycle, halts new orders once your daily trade cap or loss limit is reached, and trades only during sessions you allow.

Your trading capital always stays at your own broker under your name. You can pause automation, adjust risk limits, or disconnect any account at any time from your dashboard.`,
			},
			{
				Key:   "batasan",
				Kind:  KindCallout,
				Title: "Risk disclosure",
				Body: `Imaginary Liquidity is trading analysis and execution software, not a fund manager or financial advisor. Leveraged trading in Forex, commodities, indices, and crypto carries a high risk of loss that may exceed your initial deposit.

Review our Trading Risk Disclaimer in full before connecting a live broker account.`,
			},
			{
				Key:   "faq",
				Kind:  KindFaq,
				Title: "Frequently asked questions",
				Items: []Item{
					{
						Label: "Does Imaginary Liquidity hold or manage my funds?",
						Value: "No. Your funds stay in your own broker account at all times. The platform only delivers signal analysis and sends order instructions according to rules you enable.",
					},
					{
						Label: "Can I use my existing MT5 broker account?",
						Value: "Yes. Connect any compatible MetaTrader 5 account via our MT5 EA, Windows Desktop app, or Android connector without moving brokers.",
					},
					{
						Label: "Can I approve trades manually before execution?",
						Value: "Yes. Every account can be set to Manual approval (via dashboard or Telegram) or full Auto execution whenever you choose.",
					},
				},
			},
		},
	}
}

func pricingEN() Seed {
	return Seed{
		Slug:            "harga",
		Eyebrow:         "Plans & Pricing",
		Title:           "Start free. Scale when ready",
		Lead:            "Monitor the signal radar at no cost on Free, then unlock automated execution and multi-account scaling whenever you are ready.",
		MetaTitle:       "Pricing | Imaginary Liquidity",
		MetaDescription: "Compare Free, Basic, and Plus plans on Imaginary Liquidity for signal radar monitoring, automated multi-account execution, and ILA AI Assistant.",
		Sections: []Section{
			{
				Key:   "perbandingan",
				Kind:  KindTable,
				Title: "Compare plan limits",
				Lead:  "Choose the broker account capacity, pair coverage, and automation tier that fits your trading desk.",
			},
			{
				Key:   "faq",
				Kind:  KindFaq,
				Title: "Billing questions",
				Lead:  "Details on monthly billing cycles, upgrades, and our refund policy.",
				Items: []Item{
					{
						Label: "How does subscription billing work?",
						Value: "Paid plans are billed monthly. You can check renewal dates and download invoice history directly from the Subscription page in your dashboard.",
					},
					{
						Label: "Can I upgrade, downgrade, or cancel anytime?",
						Value: "Yes. Upgrade whenever you need more broker accounts, or turn off renewal so your current plan stays active until the end of your paid billing cycle.",
					},
					{
						Label: "Is there a free plan before subscribing?",
						Value: "Yes. The Free plan has no expiry so you can follow the signal radar and review daily setups before switching to a paid plan.",
					},
					{
						Label: "Are broker spreads or commissions included?",
						Value: "No. Spreads, commissions, and swaps are charged directly by your broker and are separate from your platform subscription.",
					},
				},
			},
			{
				Key:   "catatan",
				Kind:  KindCallout,
				Title: "Risk note",
				Body:  `A subscription grants access to analysis tools, execution connectors, and trading journals. Trading outcomes depend entirely on market conditions and the risk management you apply.`,
			},
		},
	}
}

func aboutEN() Seed {
	return Seed{
		Slug:            "tentang",
		Eyebrow:         "About Us",
		Title:           "Disciplined trading, without emotion",
		Lead:            "Most traders already have a solid plan, then hesitate when it is time to click. Imaginary Liquidity executes your rules automatically and consistently without tying you to charts all day.",
		MetaTitle:       "About | Imaginary Liquidity",
		MetaDescription: "Learn why Imaginary Liquidity was built and how it helps traders execute structured strategies automatically and consistently.",
		Sections: []Section{
			{
				Key:   "ringkas",
				Kind:  KindStats,
				Title: "Platform at a glance",
				Items: []Item{
					{Label: "Core focus", Value: "Automated signal radar, MT5 connectors, and position protection."},
					{Label: "Fund custody", Value: "100% remains in broker accounts held in your own name."},
					{Label: "Time standard", Value: "New York market sessions with WIB daily quota resets."},
				},
			},
			{
				Key:   "bangun",
				Kind:  KindCards,
				Title: "What we build",
				Items: []Item{
					{
						Label: "Explicit entry rules",
						Value: "Every signal ships with exact Entry, Stop Loss, Take Profit, and RR levels confirmed on candle close.",
						Icon:  "layers",
					},
					{
						Label: "Account stays in your hands",
						Value: "You keep full control over risk profiles, Manual or Auto mode, and broker connections at all times.",
						Icon:  "shield",
					},
					{
						Label: "Real execution analytics",
						Value: "Every trade is logged with actual broker fills, Signal vs Fill markers, and price charts for honest review.",
						Icon:  "chart",
					},
				},
			},
			{
				Key:   "prinsip",
				Kind:  KindProse,
				Title: "How we operate",
				Body: `We build software for traders who want cleaner, more consistent execution. Our engineering focus is low-latency signal delivery, transparent setup rules, and automated trade protection directly on your broker account.

User privacy and credential security come first. Account details and broker credentials are used strictly to run the services you enable and are never sold or shared with third parties.`,
			},
			{
				Key:   "tidak",
				Kind:  KindCallout,
				Title: "Our role",
				Body: `Imaginary Liquidity is a trading software and execution technology provider, not a broker, fund manager, or financial advisor. We never promise guaranteed profits because all trading carries market risk.

If any external party promises fixed returns on behalf of Imaginary Liquidity, they do not represent us.`,
			},
		},
	}
}

func helpEN() Seed {
	return Seed{
		Slug:            "bantuan",
		Eyebrow:         "Help Center",
		Title:           "Guides & support",
		Lead:            "Step-by-step guides covering account activation, MT5 connectors, risk settings, and session timezones. Still stuck? Our support team is ready to help.",
		MetaTitle:       "Help Center | Imaginary Liquidity",
		MetaDescription: "Step-by-step guides for Imaginary Liquidity: onboarding, ILA strategy, MT5 connectors, billing, security, and market timezones.",
		Sections: []Section{
			{
				Key:   "topik",
				Kind:  KindCards,
				Title: "Guide topics",
				Lead:  "Pick the topic you need help with.",
				Items: []Item{
					{
						Label: "Getting Started",
						Value: "Account activation, initial risk configuration, and linking Telegram alerts.",
						Icon:  "book",
						Href:  "/bantuan/memulai",
					},
					{
						Label: "Strategy & Signals",
						Value: "How ILA 2.0 & 3.0 work, Time Cycles, CISD confirmation, and signal filters.",
						Icon:  "layers",
						Href:  "/bantuan/strategi",
					},
					{
						Label: "Broker Accounts & Connectors",
						Value: "Connecting MT5 via EA, Windows Desktop, Android, or supported broker APIs.",
						Icon:  "plug",
						Href:  "/bantuan/akun-broker",
					},
					{
						Label: "Billing & Subscriptions",
						Value: "Monthly billing cycles, upgrades, promo vouchers, and refund terms.",
						Icon:  "card",
						Href:  "/bantuan/tagihan",
					},
					{
						Label: "Account Security",
						Value: "Two-factor authentication (2FA), active session control, and account protection.",
						Icon:  "shield",
						Href:  "/bantuan/keamanan",
					},
					{
						Label: "Market Sessions & Timezones",
						Value: "Why New York time governs market sessions while WIB governs daily quota resets.",
						Icon:  "clock",
						Href:  "/bantuan/zona-waktu",
					},
				},
			},
			{
				Key:   "kontak",
				Kind:  KindProse,
				Title: "Still need direct support?",
				Body: `Email our support team at **support@ilatrading.com**. Include your account email address and invoice number (for billing questions) so we can trace the issue quickly.

Support operates on business days. For technical issues affecting live execution, add "URGENT" to your email subject.`,
			},
		},
	}
}

func legalEN() Seed {
	return Seed{
		Slug:            "legal",
		Eyebrow:         "Legal Center",
		Title:           "Policies & legal terms",
		Lead:            "Our Terms of Service, Privacy Policy, Trading Risk Disclaimer, Refund Policy, and Fair Use Policy are published openly here.",
		MetaTitle:       "Legal Center | Imaginary Liquidity",
		MetaDescription: "Terms of Service, Privacy Policy, Trading Risk Disclaimer, Refund Policy, and Fair Use Policy for Imaginary Liquidity.",
		Sections: []Section{
			{
				Key:   "kapan",
				Kind:  KindTable,
				Title: "Document overview",
				Lead:  "Every document displays its active version number and effective date transparently.",
			},
			{
				Key:   "catatan",
				Kind:  KindCallout,
				Title: "Policy updates",
				Body:  `The version displayed on this page is the official active release. Material changes are published with a new version number and effective date.`,
			},
		},
	}
}
