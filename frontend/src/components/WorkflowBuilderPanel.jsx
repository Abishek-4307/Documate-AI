import { useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  GitBranch,
  Loader2,
  Plus,
  Save,
  Trash2,
  X,
} from "lucide-react";
import {
  MAX_WORKFLOW_STEPS,
  STEP_TYPE_LABEL_MAP,
  WORKFLOW_STEP_TYPES,
  buildStepPayloadConfiguration,
  createDefaultStepConfig,
  validateWorkflowDraft,
} from "../utils/workflowValidation";
import Button from "./Button";
import WorkflowStepConfigForm from "./WorkflowStepConfigForm";

function createStepItem(stepType, order, existingSteps) {
  const usedKeys = new Set(existingSteps.map((s) => s.step_key));
  let idx = order;
  let candidateKey = `step_${idx}_${stepType.slice(0, 6)}`;
  while (usedKeys.has(candidateKey)) {
    idx += 1;
    candidateKey = `step_${idx}_${stepType.slice(0, 6)}`;
  }

  return {
    step_key: candidateKey,
    step_order: order,
    step_type: stepType,
    name: STEP_TYPE_LABEL_MAP[stepType] || `Step ${order}`,
    configuration: createDefaultStepConfig(stepType),
    depends_on: order > 1 ? [existingSteps[order - 2].step_key] : [],
  };
}

export default function WorkflowBuilderPanel({
  initialWorkflow = null,
  availableDocuments = [],
  isSaving = false,
  saveError = "",
  onCancel,
  onSave,
}) {
  const isEditing = Boolean(initialWorkflow);

  const [name, setName] = useState(initialWorkflow?.name || "");
  const [description, setDescription] = useState(
    initialWorkflow?.description || ""
  );
  const [isEnabled, setIsEnabled] = useState(
    initialWorkflow ? Boolean(initialWorkflow.is_enabled) : true
  );
  const [stopOnFailure, setStopOnFailure] = useState(
    initialWorkflow?.configuration?.stop_on_failure ?? true
  );
  const [maxRetries, setMaxRetries] = useState(
    initialWorkflow?.configuration?.max_retries ?? 0
  );
  const [defaultOcrLang, setDefaultOcrLang] = useState(
    initialWorkflow?.configuration?.ocr_language || "eng"
  );

  const [steps, setSteps] = useState(() => {
    if (
      initialWorkflow &&
      Array.isArray(initialWorkflow.steps) &&
      initialWorkflow.steps.length > 0
    ) {
      return [...initialWorkflow.steps]
        .sort((a, b) => a.step_order - b.step_order)
        .map((s) => ({
          step_key: s.step_key,
          step_order: s.step_order,
          step_type: s.step_type,
          name: s.name,
          configuration: {
            ...createDefaultStepConfig(s.step_type),
            ...(s.configuration || {}),
          },
          depends_on: Array.isArray(s.depends_on) ? [...s.depends_on] : [],
        }));
    }
    return [
      {
        step_key: "step_1_index",
        step_order: 1,
        step_type: "document_indexing",
        name: "Index Session PDFs",
        configuration: createDefaultStepConfig("document_indexing"),
        depends_on: [],
      },
      {
        step_key: "step_2_analysis",
        step_order: 2,
        step_type: "document_analysis",
        name: "Analyze Key Findings",
        configuration: createDefaultStepConfig("document_analysis"),
        depends_on: ["step_1_index"],
      },
    ];
  });

  const [newStepType, setNewStepType] = useState("research_qa");
  const [expandedStepKeys, setExpandedStepKeys] = useState(() =>
    Object.fromEntries(steps.map((s) => [s.step_key, true]))
  );
  const [validationErrors, setValidationErrors] = useState([]);

  function reindexAndCleanDeps(nextSteps) {
    // Assign sequential 1..N step_order and reject nothing destructively unless an explicit earlier key became later
    return nextSteps.map((s, index) => ({
      ...s,
      step_order: index + 1,
    }));
  }

  function handleAddStep() {
    if (steps.length >= MAX_WORKFLOW_STEPS) return;
    setValidationErrors([]);
    const newItem = createStepItem(newStepType, steps.length + 1, steps);
    setSteps((prev) => [...prev, newItem]);
    setExpandedStepKeys((prev) => ({ ...prev, [newItem.step_key]: true }));
  }

  function handleRemoveStep(stepKey) {
    if (steps.length <= 1) {
      setValidationErrors(["Workflow must retain at least 1 step."]);
      return;
    }
    setValidationErrors([]);
    setSteps((prev) =>
      reindexAndCleanDeps(
        prev
          .filter((s) => s.step_key !== stepKey)
          .map((s) => ({
            ...s,
            depends_on: (s.depends_on || []).filter((d) => d !== stepKey),
          }))
      )
    );
  }

  function handleMoveStep(index, direction) {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= steps.length) return;
    setValidationErrors([]);

    const swapped = [...steps];
    const temp = swapped[index];
    swapped[index] = swapped[targetIndex];
    swapped[targetIndex] = temp;

    // Prune any dependency that would now point forward (maintain strict earlier-step DAG invariant)
    const reordered = swapped.map((item, idx) => {
      const earlierSet = new Set(swapped.slice(0, idx).map((e) => e.step_key));
      return {
        ...item,
        step_order: idx + 1,
        depends_on: (item.depends_on || []).filter((dep) => earlierSet.has(dep)),
      };
    });

    setSteps(reordered);
  }

  function updateStepField(index, field, value) {
    setValidationErrors([]);
    setSteps((prev) =>
      prev.map((item, idx) => {
        if (idx !== index) {
          // If step_key changed cleanly, update downstream references to it
          if (field === "step_key") {
            const oldKey = prev[index].step_key;
            return {
              ...item,
              depends_on: (item.depends_on || []).map((d) =>
                d === oldKey ? value : d
              ),
            };
          }
          return item;
        }

        if (field === "step_type") {
          return {
            ...item,
            step_type: value,
            name: STEP_TYPE_LABEL_MAP[value] || item.name,
            configuration: createDefaultStepConfig(value),
          };
        }
        return { ...item, [field]: value };
      })
    );
  }

  function toggleDependency(stepIndex, depKey) {
    setValidationErrors([]);
    setSteps((prev) =>
      prev.map((item, idx) => {
        if (idx !== stepIndex) return item;
        const current = item.depends_on || [];
        const exists = current.includes(depKey);
        return {
          ...item,
          depends_on: exists
            ? current.filter((d) => d !== depKey)
            : [...current, depKey],
        };
      })
    );
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (isSaving) return;

    const configuration = {
      stop_on_failure: Boolean(stopOnFailure),
      max_retries: Number(maxRetries),
      ocr_language: defaultOcrLang || "eng",
    };

    const draftErrors = validateWorkflowDraft({ name, configuration, steps });
    if (draftErrors.length > 0) {
      setValidationErrors(draftErrors);
      return;
    }

    const payload = {
      name: name.trim(),
      description: description.trim() ? description.trim() : null,
      configuration,
      is_enabled: Boolean(isEnabled),
      steps: [...steps]
        .sort((a, b) => a.step_order - b.step_order)
        .map((s) => ({
          step_key: s.step_key.trim(),
          step_order: s.step_order,
          step_type: s.step_type,
          name: s.name.trim(),
          configuration: buildStepPayloadConfiguration(
            s.step_type,
            s.configuration
          ),
          depends_on: [...(s.depends_on || [])],
        })),
    };

    await onSave?.(payload);
  }

  return (
    <section
      aria-label={isEditing ? "Edit AI Workflow" : "Create AI Workflow"}
      className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs"
    >
      <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            {isEditing
              ? `Edit Workflow: ${initialWorkflow.name}`
              : "Create New AI Workflow"}
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Configure up to {MAX_WORKFLOW_STEPS} sequential, dependency-verified AI steps executed with your personal BYOK key.
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Close workflow builder"
          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="mt-5 space-y-6">
        {/* Workflow Metadata & Global Execution Options */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="wf-name-input"
              className="block text-xs font-semibold text-slate-700"
            >
              Workflow Name *
            </label>
            <input
              id="wf-name-input"
              type="text"
              maxLength={160}
              value={name}
              disabled={isSaving}
              onChange={(e) => {
                setValidationErrors([]);
                setName(e.target.value);
              }}
              placeholder="e.g., Q4 Research & Executive Report Pipeline"
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="wf-max-retries"
                className="block text-xs font-semibold text-slate-700"
              >
                Transient Retries (0–1)
              </label>
              <select
                id="wf-max-retries"
                value={maxRetries}
                disabled={isSaving}
                onChange={(e) => setMaxRetries(Number(e.target.value))}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800"
              >
                <option value={0}>0 (No retries)</option>
                <option value={1}>1 retry on 503/504</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="wf-default-ocr"
                className="block text-xs font-semibold text-slate-700"
              >
                Default OCR Lang
              </label>
              <select
                id="wf-default-ocr"
                value={defaultOcrLang}
                disabled={isSaving}
                onChange={(e) => setDefaultOcrLang(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800"
              >
                <option value="eng">English (eng)</option>
                <option value="spa">Spanish (spa)</option>
                <option value="fra">French (fra)</option>
                <option value="deu">German (deu)</option>
                <option value="ara">Arabic (ara)</option>
              </select>
            </div>
          </div>
        </div>

        <div>
          <label
            htmlFor="wf-description-input"
            className="block text-xs font-semibold text-slate-700"
          >
            Description (Optional)
          </label>
          <textarea
            id="wf-description-input"
            rows={2}
            maxLength={600}
            value={description}
            disabled={isSaving}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe what this automated pipeline extracts, analyzes, or synthesizes..."
            className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap gap-6 rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-xs text-slate-700">
          <label className="inline-flex items-center gap-2 font-medium">
            <input
              type="checkbox"
              checked={Boolean(stopOnFailure)}
              onChange={(e) => setStopOnFailure(e.target.checked)}
              className="rounded border-slate-300 text-blue-600"
            />
            <span>Halt remaining steps if a step fails (stop_on_failure)</span>
          </label>
          <label className="inline-flex items-center gap-2 font-medium">
            <input
              type="checkbox"
              checked={Boolean(isEnabled)}
              onChange={(e) => setIsEnabled(e.target.checked)}
              className="rounded border-slate-300 text-blue-600"
            />
            <span>Workflow Enabled</span>
          </label>
        </div>

        {/* Ordered Steps Builder */}
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Sequential Execution Steps ({steps.length} / {MAX_WORKFLOW_STEPS})
              </h3>
              <p className="text-xs text-slate-500">
                Steps run strictly in ascending execution order; dependencies must reference earlier steps.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="wf-new-step-type" className="sr-only">
                Step Type to Add
              </label>
              <select
                id="wf-new-step-type"
                value={newStepType}
                disabled={steps.length >= MAX_WORKFLOW_STEPS || isSaving}
                onChange={(e) => setNewStepType(e.target.value)}
                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
              >
                {WORKFLOW_STEP_TYPES.map((st) => (
                  <option key={st.value} value={st.value}>
                    {st.label}
                  </option>
                ))}
              </select>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleAddStep}
                disabled={steps.length >= MAX_WORKFLOW_STEPS || isSaving}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add Step</span>
              </Button>
            </div>
          </div>

          <div className="space-y-3">
            {steps.map((step, index) => {
              const earlierSteps = steps.slice(0, index);
              const isExpanded = expandedStepKeys[step.step_key] !== false;

              return (
                <div
                  key={`${step.step_order}-${step.step_key}`}
                  className="rounded-2xl border border-slate-200 bg-slate-50/40 p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-blue-600 text-xs font-bold text-white">
                        {step.step_order}
                      </span>
                      <div>
                        <p className="text-sm font-bold text-slate-900">
                          {step.name || step.step_key}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                          <span className="rounded bg-violet-100 px-1.5 py-0.5 font-semibold text-violet-800">
                            {STEP_TYPE_LABEL_MAP[step.step_type] || step.step_type}
                          </span>
                          <span>Key: {step.step_key}</span>
                          {step.depends_on?.length > 0 && (
                            <span className="inline-flex items-center gap-1 text-blue-700">
                              <GitBranch className="h-3 w-3" aria-hidden="true" />
                              Depends on: {step.depends_on.join(", ")}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={index === 0 || isSaving}
                        onClick={() => handleMoveStep(index, -1)}
                        aria-label={`Move step ${step.step_order} up`}
                        className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-40"
                      >
                        <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        disabled={index === steps.length - 1 || isSaving}
                        onClick={() => handleMoveStep(index, 1)}
                        aria-label={`Move step ${step.step_order} down`}
                        className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-40"
                      >
                        <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedStepKeys((prev) => ({
                            ...prev,
                            [step.step_key]: !isExpanded,
                          }))
                        }
                        aria-label={
                          isExpanded
                            ? `Collapse step ${step.step_order}`
                            : `Expand step ${step.step_order}`
                        }
                        className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-100"
                      >
                        {isExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={steps.length <= 1 || isSaving}
                        onClick={() => handleRemoveStep(step.step_key)}
                        aria-label={`Remove step ${step.step_order}`}
                        className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="mt-4 space-y-4">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <div>
                          <label
                            htmlFor={`step-name-${step.step_order}`}
                            className="block text-xs font-semibold text-slate-700"
                          >
                            Step Display Name *
                          </label>
                          <input
                            id={`step-name-${step.step_order}`}
                            type="text"
                            maxLength={160}
                            value={step.name}
                            onChange={(e) =>
                              updateStepField(index, "name", e.target.value)
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`step-key-${step.step_order}`}
                            className="block text-xs font-semibold text-slate-700"
                          >
                            Step Key *
                          </label>
                          <input
                            id={`step-key-${step.step_order}`}
                            type="text"
                            maxLength={64}
                            value={step.step_key}
                            onChange={(e) =>
                              updateStepField(index, "step_key", e.target.value)
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`step-type-${step.step_order}`}
                            className="block text-xs font-semibold text-slate-700"
                          >
                            Step Type
                          </label>
                          <select
                            id={`step-type-${step.step_order}`}
                            value={step.step_type}
                            onChange={(e) =>
                              updateStepField(index, "step_type", e.target.value)
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                          >
                            {WORKFLOW_STEP_TYPES.map((st) => (
                              <option key={st.value} value={st.value}>
                                {st.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      {/* DAG Dependency Selector (strictly earlier steps only) */}
                      <div className="rounded-xl border border-slate-200 bg-white p-3">
                        <p className="text-xs font-semibold text-slate-700">
                          Prerequisite Steps (DAG Dependencies)
                        </p>
                        {earlierSteps.length === 0 ? (
                          <p className="mt-1 text-[11px] text-slate-500">
                            Step 1 starts the pipeline and cannot depend on other steps.
                          </p>
                        ) : (
                          <div className="mt-2 flex flex-wrap gap-2">
                            {earlierSteps.map((prevStep) => {
                              const checked = (step.depends_on || []).includes(
                                prevStep.step_key
                              );
                              return (
                                <label
                                  key={prevStep.step_key}
                                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs ${
                                    checked
                                      ? "border-violet-500 bg-violet-50 font-semibold text-violet-900"
                                      : "border-slate-200 bg-slate-50 text-slate-700"
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() =>
                                      toggleDependency(index, prevStep.step_key)
                                    }
                                    className="rounded border-slate-300 text-violet-600"
                                  />
                                  <span>
                                    #{prevStep.step_order}: {prevStep.name || prevStep.step_key}
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      <WorkflowStepConfigForm
                        step={step}
                        availableDocuments={availableDocuments}
                        onChangeConfig={(nextCfg) =>
                          updateStepField(index, "configuration", nextCfg)
                        }
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {(validationErrors.length > 0 || saveError) && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800"
          >
            <div className="flex items-center gap-2 font-bold">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
              <span>Please resolve the following workflow validation issue(s):</span>
            </div>
            <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
              {validationErrors.map((errMsg, i) => (
                <li key={`verr-${i}`}>{errMsg}</li>
              ))}
              {saveError && <li>{saveError}</li>}
            </ul>
          </div>
        )}

        <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-4">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onCancel}
            disabled={isSaving}
          >
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="md" disabled={isSaving}>
            {isSaving ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Saving Workflow...</span>
              </>
            ) : (
              <>
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>{isEditing ? "Save Changes" : "Create Workflow"}</span>
              </>
            )}
          </Button>
        </div>
      </form>
    </section>
  );
}
