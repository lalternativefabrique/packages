import type { CodeNote } from "../src";

export interface CodeSample {
  path: string;
  before: string;
  after: string;
  notes?: CodeNote[];
}

export const CODE: Record<string, CodeSample> = {
  tsx: {
    path: "web/src/components/skill-model.tsx",
    before: `import { useState } from "react";
import { useTranslation } from "react-i18next";

type Props = { value: string; models: Model[]; onChange: (id: string) => void };

export function SkillModel({ value, models, onChange }: Props) {
  const { t } = useTranslation();
  const [options, setOptions] = useState<Model[]>([]);
  const current = models.find((m) => m.id === value);
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {models.map((m) => (
        <option key={m.id} value={m.id}>
          {m.name}
        </option>
      ))}
    </select>
  );
}
`,
    after: `import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ModelChooser } from "./skill-model-chooser";

type Props = { value: string; models: Model[]; onChange: (id: string) => void };

export function SkillModel({ value, models, onChange }: Props) {
  const { t } = useTranslation();
  const [choosing, setChoosing] = useState(false);
  const current = models.find((m) => m.id === value);
  return (
    <>
      <button type="button" onClick={() => setChoosing(true)}>
        {current ? modelLabel(current) : t("skills.noModel")}
      </button>
      {choosing && <ModelChooser models={models} onPick={onChange} onClose={() => setChoosing(false)} />}
    </>
  );
}
`,
    notes: [{ line: 13, author: "Review", text: "The button has no aria-label when no model is picked." }],
  },
  go: {
    path: "core/billing/costs.go",
    before: `package billing

import "fmt"

// Cost is what one call costs, in micros.
func Cost(model string, tokens int) (int64, error) {
	price, ok := prices[model]
	if !ok {
		return 0, fmt.Errorf("unknown model %q", model)
	}
	return int64(tokens) * price / 1000, nil
}
`,
    after: `package billing

import (
	"errors"
	"fmt"
)

var ErrUnknownModel = errors.New("unknown model")

// Cost is what one call costs, in micros.
func Cost(model string, tokens int) (int64, error) {
	price, ok := catalog.Price(model)
	if !ok {
		return 0, fmt.Errorf("%w: %q", ErrUnknownModel, model)
	}
	return int64(tokens) * price / 1_000_000, nil
}
`,
  },
  yaml: {
    path: ".sklp/stack/dev.yaml",
    before: `services:
  core:
    command: go run ./apps/core
    env_files: [.env]
    port: 4100
  web:
    command: pnpm dev
    port: 5273
`,
    after: `services:
  core:
    command: go run ./apps/core
    env_files: [.env, .env.local]
    port: 4100
    depends_on: [postgres, nats]
  web:
    command: pnpm --dir apps/web dev
    port: 5273
`,
  },
  plain: {
    path: "LICENSE",
    before: "Copyright 2025 l'alternative\nAll rights reserved.\n",
    after: "Copyright 2026 l'alternative\nAll rights reserved.\n",
  },
};

export const PROSE = {
  id: "intro",
  label: "Introduction",
  before:
    "Kapal est un outil pour les développeurs. Il permet de lancer des agents qui travaillent sur le code.\n\nChaque agent a son propre dossier.",
  after:
    "Kapal est l'atelier des développeurs qui travaillent avec des agents. Il les lance, les suit et relit ce qu'ils changent.\n\nChaque agent travaille dans son propre worktree.",
};
