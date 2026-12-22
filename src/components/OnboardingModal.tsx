import { useState } from 'react';
import { ArrowRight, CheckCircle2, LayoutTemplate, Play, Plus, Workflow, X, Zap } from 'lucide-react';

interface OnboardingModalProps {
  open: boolean;
  onClose: () => void;
  onCreateWorkflow: () => void;
  onBrowseTemplates: () => void;
}

const STEPS = [
  {
    title: 'Welcome to FlowLite',
    subtitle: 'Lightweight, local-first workflow automation built for clarity and speed.',
  },
  {
    title: 'How automation works',
    subtitle: 'Every workflow connects a Trigger, optional Logic or Transforms, and Actions.',
  },
  {
    title: 'A real example flow',
    subtitle: 'Here is how a single trigger fans out conditionally and writes output locally.',
  },
  {
    title: 'Create your first workflow',
    subtitle: 'Start from a blank canvas or edit the preloaded Starter Workspace Flow.',
  },
  {
    title: 'Or begin with a template',
    subtitle: 'Pick a ready-made template for files, monitoring, reminders, or GitHub.',
  },
];

export function OnboardingModal({
  open,
  onClose,
  onCreateWorkflow,
  onBrowseTemplates,
}: OnboardingModalProps) {
  const [step, setStep] = useState(0);

  if (!open) return null;

  const isLast = step === STEPS.length - 1;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
    >
      <div className="fl-enter w-full max-w-lg rounded-[14px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 dark:border-[#292C34]">
          <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-[#9CA3AF]">
            <span>Step {step + 1} of {STEPS.length}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 text-xs font-medium text-gray-500 hover:text-gray-800 dark:text-[#9CA3AF] dark:hover:text-[#F3F4F6]"
          >
            Skip
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <div>
            <h2 id="onboarding-title" className="text-lg font-semibold text-gray-900 dark:text-[#F3F4F6]">
              {STEPS[step].title}
            </h2>
            <p className="mt-1 text-sm text-gray-600 dark:text-[#9CA3AF] leading-relaxed">
              {STEPS[step].subtitle}
            </p>
          </div>

          {step === 0 && (
            <div className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] p-4 space-y-2.5 text-xs text-gray-600 dark:text-[#9CA3AF]">
              <div className="flex items-center gap-2.5 text-gray-900 dark:text-[#F3F4F6] font-medium">
                <Zap className="w-4 h-4 text-[#8B7CFF]" aria-hidden="true" />
                Runs locally with SQLite persistence
              </div>
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#22C55E]" aria-hidden="true" />
                No mandatory cloud accounts or subscriptions
              </div>
              <div className="flex items-center gap-2.5">
                <Workflow className="w-4 h-4 text-[#6C8CFF]" aria-hidden="true" />
                Visual node editor with real-time execution streaming
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="grid grid-cols-3 gap-3 text-xs">
              {[
                { label: '1. Trigger', desc: 'Starts manually, on a schedule, or via webhook.' },
                { label: '2. Logic', desc: 'Filter, branch with If/Else, or format JSON safely.' },
                { label: '3. Action', desc: 'Write files, call REST APIs, or send alerts.' },
              ].map((item) => (
                <div
                  key={item.label}
                  className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] p-3"
                >
                  <div className="font-semibold text-gray-900 dark:text-[#F3F4F6]">{item.label}</div>
                  <p className="mt-1 text-[11px] leading-relaxed text-gray-500 dark:text-[#9CA3AF]">
                    {item.desc}
                  </p>
                </div>
              ))}
            </div>
          )}

          {step === 2 && (
            <div className="flex items-center justify-between gap-2 rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] p-4 text-xs overflow-x-auto">
              <div className="shrink-0 rounded-[8px] border border-[#8B7CFF]/40 bg-white dark:bg-[#191B20] px-3 py-2 font-medium text-gray-900 dark:text-[#F3F4F6]">
                Manual Trigger
              </div>
              <ArrowRight className="w-3.5 h-3.5 text-gray-400 shrink-0" aria-hidden="true" />
              <div className="shrink-0 rounded-[8px] border border-[#F59E0B]/40 bg-white dark:bg-[#191B20] px-3 py-2 font-medium text-gray-900 dark:text-[#F3F4F6]">
                If Count &gt; 2
              </div>
              <ArrowRight className="w-3.5 h-3.5 text-gray-400 shrink-0" aria-hidden="true" />
              <div className="shrink-0 rounded-[8px] border border-[#22C55E]/40 bg-white dark:bg-[#191B20] px-3 py-2 font-medium text-gray-900 dark:text-[#F3F4F6]">
                Write File
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] p-4 flex items-center justify-between gap-4">
              <div className="text-xs text-gray-600 dark:text-[#9CA3AF]">
                Jump straight into the visual editor with a ready trigger node.
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onCreateWorkflow();
                }}
                className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#8B7CFF] hover:bg-[#7b6bff] px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Create workflow
              </button>
            </div>
          )}

          {step === 4 && (
            <div className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] p-4 flex items-center justify-between gap-4">
              <div className="text-xs text-gray-600 dark:text-[#9CA3AF]">
                Explore 8 working automation templates and customize any graph.
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onBrowseTemplates();
                }}
                className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#8B7CFF] hover:bg-[#7b6bff] px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap shrink-0 transition-colors"
              >
                <LayoutTemplate className="w-3.5 h-3.5" aria-hidden="true" />
                Browse templates
              </button>
            </div>
          )}

          {/* Step progress dots */}
          <div className="flex items-center justify-between pt-2">
            <div className="flex items-center gap-1.5">
              {STEPS.map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  aria-label={`Go to step ${idx + 1}`}
                  onClick={() => setStep(idx)}
                  className={`h-1.5 rounded-full transition-all ${
                    idx === step ? 'w-5 bg-[#8B7CFF]' : 'w-1.5 bg-gray-300 dark:bg-[#292C34]'
                  }`}
                />
              ))}
            </div>

            <div className="flex items-center gap-2">
              {step > 0 && (
                <button
                  type="button"
                  onClick={() => setStep((s) => s - 1)}
                  className="px-3 py-1.5 rounded-[6px] border border-gray-200 dark:border-[#292C34] text-xs font-medium text-gray-700 dark:text-[#D1D5DB] hover:bg-gray-100 dark:hover:bg-[#202229] transition-colors"
                >
                  Back
                </button>
              )}
              {!isLast ? (
                <button
                  type="button"
                  onClick={() => setStep((s) => s + 1)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[6px] bg-[#8B7CFF] hover:bg-[#7b6bff] text-xs font-medium text-white transition-colors"
                >
                  Next
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[6px] bg-[#8B7CFF] hover:bg-[#7b6bff] text-xs font-medium text-white transition-colors"
                >
                  <Play className="w-3 h-3" aria-hidden="true" />
                  Get started
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
