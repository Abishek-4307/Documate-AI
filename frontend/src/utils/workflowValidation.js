/**
 * Frontend validation, defaults, and DAG dependency helpers aligned with
 * backend app/schemas/ai_workflow.py (Phase 14 Task 5).
 */

export const MAX_WORKFLOW_STEPS = 6;
export const MAX_WORKFLOW_RETRIES = 1;
export const STEP_KEY_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export const WORKFLOW_STEP_TYPES = [
  {
    value: "document_indexing",
    label: "Document Indexing",
    shortLabel: "Index PDFs",
    description:
      "Prepare and index attached PDFs (with OCR fallback when needed) for downstream retrieval.",
  },
  {
    value: "document_analysis",
    label: "Document Analysis",
    shortLabel: "Analyze PDFs",
    description:
      "Extract key themes, facts, and takeaways across target PDFs without polluting Q&A threads.",
  },
  {
    value: "research_qa",
    label: "Research Q&A",
    shortLabel: "Research Q&A",
    description:
      "Answer a focused multi-document question using balanced semantic retrieval and citations.",
  },
  {
    value: "deep_reasoning",
    label: "Deep Reasoning",
    shortLabel: "Deep Reasoning",
    description:
      "Run multi-step decomposition, iterative evidence evaluation, and cross-document synthesis.",
  },
  {
    value: "document_comparison",
    label: "Document Comparison",
    shortLabel: "Compare PDFs",
    description:
      "Compare similarities, conflicts, and differences across at least 2 target PDF documents.",
  },
  {
    value: "report_generation",
    label: "Report Generation",
    shortLabel: "PDF Report",
    description:
      "Synthesize evidence and generate a searchable, downloadable PDF saved to My Documents.",
  },
];

export const STEP_TYPE_LABEL_MAP = Object.fromEntries(
  WORKFLOW_STEP_TYPES.map((t) => [t.value, t.label])
);

export function createDefaultStepConfig(stepType) {
  switch (stepType) {
    case "document_indexing":
      return {
        ocr_language: "eng",
        force_reindex: false,
        document_ids: null,
      };
    case "document_analysis":
      return {
        focus:
          "Analyze key themes, facts, risks, and core takeaways across the selected documents.",
        top_k: 10,
        ocr_language: "eng",
        document_ids: null,
        use_upstream_context: true,
      };
    case "research_qa":
      return {
        question: "",
        top_k: 10,
        ocr_language: "eng",
        document_ids: null,
        use_upstream_context: true,
      };
    case "deep_reasoning":
      return {
        question: "",
        top_k: 10,
        ocr_language: "eng",
        document_ids: null,
        use_upstream_context: true,
      };
    case "document_comparison":
      return {
        comparison_focus:
          "Compare similarities, key differences, agreements, and conflicting statements across the documents.",
        top_k: 12,
        ocr_language: "eng",
        document_ids: null,
        use_upstream_context: true,
      };
    case "report_generation":
      return {
        report_type: "comprehensive_research",
        template_id: null,
        instructions: "",
        title: null,
        detail_level: "standard",
        audience: null,
        reasoning_mode: "deep",
        include_title_page: true,
        include_table_of_contents: false,
        include_references: true,
        page_size: "a4",
        font_family: "liberation_sans",
        allow_font_fallback: true,
        font_size: "standard",
        output_filename: null,
        ocr_language: "eng",
        document_ids: null,
        use_upstream_context: true,
      };
    default:
      return {};
  }
}

export function buildStepPayloadConfiguration(stepType, rawCfg = {}) {
  const defaults = createDefaultStepConfig(stepType);
  const cfg = { ...defaults, ...rawCfg };

  if (stepType === "document_indexing") {
    return {
      ocr_language: (cfg.ocr_language || "eng").trim() || "eng",
      force_reindex: Boolean(cfg.force_reindex),
      document_ids:
        Array.isArray(cfg.document_ids) && cfg.document_ids.length > 0
          ? cfg.document_ids
          : null,
    };
  }

  if (stepType === "document_analysis") {
    return {
      focus: (cfg.focus || "").trim(),
      top_k: Number(cfg.top_k) || 10,
      ocr_language: (cfg.ocr_language || "eng").trim() || "eng",
      document_ids:
        Array.isArray(cfg.document_ids) && cfg.document_ids.length > 0
          ? cfg.document_ids
          : null,
      use_upstream_context: cfg.use_upstream_context !== false,
    };
  }

  if (stepType === "research_qa" || stepType === "deep_reasoning") {
    return {
      question: (cfg.question || "").trim(),
      top_k: Number(cfg.top_k) || 10,
      ocr_language: (cfg.ocr_language || "eng").trim() || "eng",
      document_ids:
        Array.isArray(cfg.document_ids) && cfg.document_ids.length > 0
          ? cfg.document_ids
          : null,
      use_upstream_context: cfg.use_upstream_context !== false,
    };
  }

  if (stepType === "document_comparison") {
    return {
      comparison_focus: (cfg.comparison_focus || "").trim(),
      top_k: Math.max(2, Number(cfg.top_k) || 12),
      ocr_language: (cfg.ocr_language || "eng").trim() || "eng",
      document_ids:
        Array.isArray(cfg.document_ids) && cfg.document_ids.length > 0
          ? cfg.document_ids
          : null,
      use_upstream_context: cfg.use_upstream_context !== false,
    };
  }

  if (stepType === "report_generation") {
    return {
      report_type: cfg.report_type || "comprehensive_research",
      template_id: cfg.template_id ? cfg.template_id : null,
      instructions: (cfg.instructions || "").trim(),
      title: cfg.title && cfg.title.trim() ? cfg.title.trim() : null,
      detail_level: cfg.detail_level || "standard",
      audience: cfg.audience && cfg.audience.trim() ? cfg.audience.trim() : null,
      reasoning_mode: cfg.reasoning_mode || "deep",
      include_title_page: cfg.include_title_page !== false,
      include_table_of_contents: Boolean(cfg.include_table_of_contents),
      include_references: cfg.include_references !== false,
      page_size: cfg.page_size || "a4",
      font_family: cfg.font_family || "liberation_sans",
      allow_font_fallback: cfg.allow_font_fallback !== false,
      font_size: cfg.font_size || "standard",
      output_filename:
        cfg.output_filename && cfg.output_filename.trim()
          ? cfg.output_filename.trim()
          : null,
      ocr_language: (cfg.ocr_language || "eng").trim() || "eng",
      document_ids:
        Array.isArray(cfg.document_ids) && cfg.document_ids.length > 0
          ? cfg.document_ids
          : null,
      use_upstream_context: cfg.use_upstream_context !== false,
    };
  }

  return cfg;
}

/**
 * Checks whether the directed dependency graph contains any cycle, self-reference,
 * unknown reference, or forward reference against step_order.
 */
export function validateWorkflowDraft({ name, configuration, steps }) {
  const errors = [];

  const trimmedName = (name || "").trim();
  if (!trimmedName) {
    errors.push("Workflow name is required.");
  } else if (trimmedName.length > 160) {
    errors.push("Workflow name cannot exceed 160 characters.");
  }

  const maxRetries = Number(configuration?.max_retries ?? 0);
  if (
    !Number.isInteger(maxRetries) ||
    maxRetries < 0 ||
    maxRetries > MAX_WORKFLOW_RETRIES
  ) {
    errors.push(
      `Max retries must be an integer between 0 and ${MAX_WORKFLOW_RETRIES}.`
    );
  }

  if (!Array.isArray(steps) || steps.length === 0) {
    errors.push("Add at least 1 workflow step.");
    return errors;
  }

  if (steps.length > MAX_WORKFLOW_STEPS) {
    errors.push(
      `Workflows support at most ${MAX_WORKFLOW_STEPS} sequential steps.`
    );
  }

  const ordered = [...steps].sort((a, b) => a.step_order - b.step_order);
  const seenKeys = new Set();
  const seenOrders = new Set();
  const earlierKeys = new Set();
  const keyToDeps = new Map();

  for (const step of ordered) {
    const key = (step.step_key || "").trim();
    const label = step.name?.trim() || key || `Step ${step.step_order}`;

    if (!STEP_KEY_PATTERN.test(key)) {
      errors.push(
        `Step ${step.step_order} key "${key}" must use 1-64 alphanumeric, underscore, or hyphen characters.`
      );
    }
    if (seenKeys.has(key)) {
      errors.push(`Duplicate step key "${key}". Each step needs a unique key.`);
    }
    if (seenOrders.has(step.step_order)) {
      errors.push(`Duplicate step order ${step.step_order}.`);
    }
    if (!(step.name || "").trim()) {
      errors.push(`Step ${step.step_order} (${key}) requires a display name.`);
    }

    seenKeys.add(key);
    seenOrders.add(step.step_order);
    keyToDeps.set(key, step.depends_on || []);

    for (const dep of step.depends_on || []) {
      if (dep === key) {
        errors.push(`Step "${label}" cannot depend on itself.`);
      } else if (!earlierKeys.has(dep)) {
        errors.push(
          `Step "${label}" has invalid or forward dependency "${dep}". Dependencies must reference earlier steps.`
        );
      }
    }

    // Per-step config validation aligned with backend STEP_CONFIG_VALIDATORS
    const cfg = step.configuration || {};
    if (step.step_type === "document_analysis") {
      if ((cfg.focus || "").trim().length < 3) {
        errors.push(`Step "${label}": analysis focus must be at least 3 characters.`);
      }
    } else if (
      step.step_type === "research_qa" ||
      step.step_type === "deep_reasoning"
    ) {
      if (!(cfg.question || "").trim()) {
        errors.push(`Step "${label}": research question cannot be empty.`);
      }
    } else if (step.step_type === "document_comparison") {
      if ((cfg.comparison_focus || "").trim().length < 3) {
        errors.push(
          `Step "${label}": comparison focus must be at least 3 characters.`
        );
      }
      if (
        Array.isArray(cfg.document_ids) &&
        cfg.document_ids.length > 0 &&
        cfg.document_ids.length < 2
      ) {
        errors.push(
          `Step "${label}": Document Comparison requires selecting at least 2 documents (or leave empty to use session documents).`
        );
      }
    } else if (step.step_type === "report_generation") {
      if ((cfg.instructions || "").trim().length < 3) {
        errors.push(
          `Step "${label}": report instructions must be at least 3 characters.`
        );
      }
    }

    if (Array.isArray(cfg.document_ids) && cfg.document_ids.length > 10) {
      errors.push(`Step "${label}": cannot select more than 10 documents.`);
    }

    earlierKeys.add(key);
  }

  // Explicit cycle check using DFS (guards programmatic or manual unordered edits)
  const visiting = new Set();
  const visited = new Set();
  function hasCycle(node) {
    if (visiting.has(node)) return true;
    if (visited.has(node)) return false;
    visiting.add(node);
    for (const dep of keyToDeps.get(node) || []) {
      if (keyToDeps.has(dep) && hasCycle(dep)) return true;
    }
    visiting.delete(node);
    visited.add(node);
    return false;
  }
  for (const key of keyToDeps.keys()) {
    if (hasCycle(key)) {
      errors.push("Circular step dependency detected in workflow.");
      break;
    }
  }

  return errors;
}

export function formatDurationMs(startedAt, completedAt) {
  if (!startedAt || !completedAt) return null;
  const start = new Date(startedAt).getTime();
  const end = new Date(completedAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    return null;
  }
  const totalSec = (end - start) / 1000;
  if (totalSec < 1) return `${Math.round(end - start)} ms`;
  if (totalSec < 60) return `${totalSec.toFixed(1)} s`;
  const mins = Math.floor(totalSec / 60);
  const remSec = Math.round(totalSec % 60);
  return `${mins}m ${remSec}s`;
}
