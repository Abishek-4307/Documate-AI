import { ArrowLeft, KeyRound, MessageSquareText } from "lucide-react";
import AiApiKeySettingsCard from "../components/AiApiKeySettingsCard";
import Button from "../components/Button";
import PageHeader from "../components/PageHeader";

export default function AiSettingsPage() {
  return (
    <div className="flex-1 bg-slate-50/40 pb-16">
      <PageHeader
        badge="AI Configuration"
        title="AI Provider & API Key Settings"
        description="Configure your personal OpenAI API key to power AI PDF Chat embeddings and grounded answers."
        icon={<KeyRound className="h-6 w-6" aria-hidden="true" />}
      />

      <div className="mx-auto max-w-4xl space-y-6 px-4 py-10 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button to="/profile" variant="outline" size="sm">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to Profile</span>
          </Button>
          <Button to="/tools/chat-with-pdf" variant="secondary" size="sm">
            <MessageSquareText className="h-4 w-4" aria-hidden="true" />
            <span>Go to Chat with PDF</span>
          </Button>
        </div>

        <AiApiKeySettingsCard />
      </div>
    </div>
  );
}
