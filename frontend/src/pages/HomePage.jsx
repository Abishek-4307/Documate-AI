import { useState } from "react";
import { ArrowRight, Check, Sparkles } from "lucide-react";
import Button from "../components/Button";
import HeroSection from "../components/HeroSection";
import ToolCard from "../components/ToolCard";
import ToolIcon from "../components/ToolIcon";
import ToolPreviewModal from "../components/ToolPreviewModal";
import {
  AI_FEATURES,
  POPULAR_TOOLS,
  WHY_DOCUMATE_BENEFITS,
} from "../data/toolsCatalog";

const PRICING_TIERS = [
  {
    name: "Starter",
    price: "$0",
    period: "forever",
    description: "Essential PDF organization, compression, and conversion tools.",
    features: [
      "Merge, split, and organize PDFs",
      "Standard PDF compression",
      "PDF to Word & JPG conversions",
      "Client-side file validation",
    ],
    ctaLabel: "Get Started Free",
    to: "/register",
    highlighted: false,
  },
  {
    name: "DocuMate Pro AI",
    price: "Preview",
    period: "upcoming",
    description:
      "Full PDF toolkit paired with AI chat, summaries, notes, and translation.",
    features: [
      "All Starter PDF utilities",
      "Chat with PDF & AI summaries",
      "AI notes & question generation",
      "Multi-language document translation",
    ],
    ctaLabel: "Explore AI Roadmap",
    to: "/#ai-features",
    highlighted: true,
  },
];

export default function HomePage() {
  const [selectedUpcomingTool, setSelectedUpcomingTool] = useState(null);

  return (
    <div>
      <HeroSection />

      {/* Popular PDF Tools */}
      <section className="bg-slate-50/70 py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div className="max-w-2xl">
              <span className="text-xs font-semibold tracking-wider text-blue-600 uppercase">
                Core Utilities
              </span>
              <h2 className="mt-2 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
                Popular PDF Tools
              </h2>
              <p className="mt-2 text-base text-slate-600">
                Start with our most frequently used document tools—clean, fast,
                and organized for everyday work.
              </p>
            </div>
            <Button to="/tools" variant="outline" size="md">
              <span>View All 20+ Tools</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {POPULAR_TOOLS.map((tool) => (
              <ToolCard
                key={tool.id}
                tool={tool}
                onSelectUpcoming={setSelectedUpcomingTool}
              />
            ))}
          </div>
        </div>
      </section>

      {/* AI Features Section (Presentation Only) */}
      <section
        id="ai-features"
        className="scroll-mt-20 border-y border-slate-200 bg-white py-16 sm:py-20"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-violet-200 bg-violet-50 px-3.5 py-1 text-xs font-semibold text-violet-700">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>AI Intelligence Roadmap</span>
            </span>
            <h2 className="mt-4 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
              Smarter Document Workflows with AI
            </h2>
            <p className="mt-3 text-base text-slate-600">
              Explore the upcoming AI capabilities designed to help you read,
              summarize, translate, and analyze PDFs effortlessly.
            </p>
          </div>

          <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {AI_FEATURES.map((feature) => (
              <div
                key={feature.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50/50 p-6 transition-colors hover:border-violet-300 hover:bg-white"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-violet-100 text-violet-700">
                      <ToolIcon name={feature.icon} className="h-5 w-5" />
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${
                        feature.route
                          ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                          : "bg-white text-violet-700 ring-violet-200"
                      }`}
                    >
                      {feature.route ? "Available Now" : "Coming Soon"}
                    </span>
                  </div>
                  <h3 className="mt-4 text-lg font-semibold text-slate-900">
                    {feature.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">
                    {feature.description}
                  </p>
                  {feature.route && (
                    <div className="mt-4">
                      <Button to={feature.route} variant="outline" size="sm">
                        <span>Open {feature.title}</span>
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Why DocuMate AI */}
      <section className="bg-slate-50/70 py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <span className="text-xs font-semibold tracking-wider text-blue-600 uppercase">
              Why DocuMate AI?
            </span>
            <h2 className="mt-2 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
              Built for Speed, Clarity, and Trust
            </h2>
            <p className="mt-3 text-base text-slate-600">
              Every part of DocuMate AI is crafted to keep document workflows
              predictable, secure, and effortless.
            </p>
          </div>

          <div className="mt-12 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {WHY_DOCUMATE_BENEFITS.map((benefit) => (
              <div
                key={benefit.id}
                className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs"
              >
                <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                  <ToolIcon name={benefit.icon} className="h-5 w-5" />
                </span>
                <h3 className="mt-4 text-lg font-semibold text-slate-900">
                  {benefit.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">
                  {benefit.description}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Pricing Preview Section (Presentation Only) */}
      <section
        id="pricing"
        className="scroll-mt-20 border-t border-slate-200 bg-white py-16 sm:py-20"
      >
        <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <span className="text-xs font-semibold tracking-wider text-violet-600 uppercase">
              Plans Preview
            </span>
            <h2 className="mt-2 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
              Simple Plans for Individuals &amp; Teams
            </h2>
            <p className="mt-3 text-base text-slate-600">
              Start with essential PDF tools for free, and unlock advanced AI
              assistance as upcoming phases roll out.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-2">
            {PRICING_TIERS.map((tier) => (
              <div
                key={tier.name}
                className={`flex flex-col justify-between rounded-2xl border p-7 ${
                  tier.highlighted
                    ? "border-violet-300 bg-violet-50/30 shadow-sm"
                    : "border-slate-200 bg-white"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-bold text-slate-900">
                      {tier.name}
                    </h3>
                    {tier.highlighted && (
                      <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-xs font-semibold text-violet-700">
                        AI Suite
                      </span>
                    )}
                  </div>
                  <div className="mt-4 flex items-baseline gap-2">
                    <span className="text-3xl font-extrabold text-slate-900">
                      {tier.price}
                    </span>
                    <span className="text-sm text-slate-500">
                      / {tier.period}
                    </span>
                  </div>
                  <p className="mt-3 text-sm text-slate-600">
                    {tier.description}
                  </p>
                  <ul className="mt-6 space-y-2.5 text-sm text-slate-700">
                    {tier.features.map((item) => (
                      <li key={item} className="flex items-center gap-2.5">
                        <Check
                          className="h-4 w-4 shrink-0 text-blue-600"
                          aria-hidden="true"
                        />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-8">
                  <Button
                    to={tier.to}
                    variant={tier.highlighted ? "violet" : "outline"}
                    size="md"
                    className="w-full"
                  >
                    {tier.ctaLabel}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Call to Action */}
      <section className="px-4 py-16 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl rounded-3xl bg-slate-900 px-6 py-14 text-center text-white shadow-lg sm:px-12">
          <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
            Ready to Streamline Your PDF Workflow?
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-base text-slate-300">
            Jump straight into our PDF workspaces or explore the full suite of
            tools built for modern document productivity.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
            <Button to="/tools" variant="primary" size="lg">
              <span>Explore All PDF Tools</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button
              to="/register"
              variant="outline"
              size="lg"
              className="border-slate-700 bg-slate-800 text-white hover:border-slate-500 hover:bg-slate-700 hover:text-white"
            >
              Create Free Account
            </Button>
          </div>
        </div>
      </section>

      <ToolPreviewModal
        tool={selectedUpcomingTool}
        onClose={() => setSelectedUpcomingTool(null)}
      />
    </div>
  );
}
