import { useRef, useState } from "react";
import { Check, Plus, RotateCcw } from "lucide-react";
import { calculateSMSStats } from "../utils/smsUtils";

export function TemplateEditActions({
  activeTemplate,
  value,
  onChange,
  onSaveTemplate,
  onResetTemplate,
  disabled,
}) {
  if (!activeTemplate || (!onSaveTemplate && !onResetTemplate)) return null;
  const isDirty = value !== activeTemplate.text;
  const isSavedCustom = Boolean(activeTemplate.isEdited);
  if (!isDirty && !isSavedCustom) return null;

  return (
    <div className="template-edit-bar">
      <small>
        {isDirty ? "Template edited for this SMS" : "Saved custom template"}
      </small>
      <div className="template-edit-actions">
        {isDirty && onSaveTemplate && (
          <button
            type="button"
            className="btn-chip"
            disabled={disabled || !value.trim()}
            onClick={() => onSaveTemplate(activeTemplate.id, value)}
          >
            <Check size={12} />
            Save to template
          </button>
        )}
        {isDirty && (
          <button
            type="button"
            className="btn-chip"
            disabled={disabled}
            onClick={() => onChange(activeTemplate.text)}
          >
            <RotateCcw size={12} />
            Revert
          </button>
        )}
        {isSavedCustom && onResetTemplate && (
          <button
            type="button"
            className="btn-chip"
            disabled={disabled}
            onClick={() => {
              onResetTemplate(activeTemplate.id);
              onChange(activeTemplate.defaultText ?? activeTemplate.text);
            }}
          >
            Reset default
          </button>
        )}
      </div>
    </div>
  );
}

function SingleRoleEditor({
  idPrefix,
  title,
  badgeText,
  badgeTone,
  recipientCount,
  value,
  onChange,
  tags,
  placeholder,
  templates,
  onSaveTemplate,
  onResetTemplate,
  disabled,
}) {
  const textareaRef = useRef(null);
  const [selectedId, setSelectedId] = useState(
    () =>
      templates?.find((t) => t.text === value)?.id || templates?.[0]?.id || "",
  );
  const stats = calculateSMSStats(value);
  const activeTemplate = templates?.find((t) => t.id === selectedId) || null;

  function insertTag(tag) {
    const start = textareaRef.current?.selectionStart ?? value.length;
    const end = textareaRef.current?.selectionEnd ?? value.length;
    onChange(value.slice(0, start) + tag + value.slice(end));
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(
        start + tag.length,
        start + tag.length,
      );
    });
  }

  return (
    <div className="role-editor-card">
      <div className="role-editor-header">
        <div>
          <strong>{title}</strong>
          <small>
            {recipientCount}{" "}
            {recipientCount === 1 ? "recipient" : "recipients"} selected
          </small>
        </div>
        <span className={`badge ${badgeTone}`}>{badgeText}</span>
      </div>

      {templates?.length > 0 && (
        <label className="field">
          Preset template ({badgeText})
          <select
            aria-label={`${title} preset`}
            disabled={disabled}
            value={selectedId}
            onChange={(e) => {
              const nextId = e.target.value;
              setSelectedId(nextId);
              const found = templates.find((t) => t.id === nextId);
              if (found) onChange(found.text);
            }}
          >
            <option value="" disabled>
              Select a template…
            </option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.isEdited ? `${t.name} (edited)` : t.name}
              </option>
            ))}
          </select>
        </label>
      )}

      <label className="field" htmlFor={`${idPrefix}-message`}>
        {title}
        <textarea
          id={`${idPrefix}-message`}
          ref={textareaRef}
          aria-label={title}
          rows={4}
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
        />
      </label>

      <TemplateEditActions
        activeTemplate={activeTemplate}
        value={value}
        onChange={onChange}
        onSaveTemplate={onSaveTemplate}
        onResetTemplate={onResetTemplate}
        disabled={disabled}
      />

      <div className="variable-row">
        <span>Personalize:</span>
        {tags.map((tag) => (
          <button
            type="button"
            key={tag}
            disabled={disabled}
            onClick={() => insertTag(`{${tag}}`)}
          >
            <Plus size={10} />
            {tag}
          </button>
        ))}
      </div>

      <div className="message-stats">
        <span>
          {stats.charCount} characters · {stats.parts} parts (template)
        </span>
        <span>{stats.isUnicode ? "Unicode" : "GSM-7"}</span>
      </div>
    </div>
  );
}

export default function SplitMessageEditors({
  staffMessage,
  onStaffChange,
  workerMessage,
  onWorkerChange,
  staffCount,
  workerCount,
  tags,
  staffTemplates,
  workerTemplates,
  templates,
  onSaveTemplate,
  onResetTemplate,
  disabled,
}) {
  return (
    <div className="split-editors">
      <SingleRoleEditor
        idPrefix="staff"
        title="Staff message (KADS)"
        badgeText="Staff · KADS · HR Division"
        badgeTone="blue"
        recipientCount={staffCount}
        value={staffMessage}
        onChange={onStaffChange}
        tags={tags}
        templates={staffTemplates || templates}
        onSaveTemplate={onSaveTemplate}
        onResetTemplate={onResetTemplate}
        disabled={disabled}
        placeholder="Write message for Staff (KADS — reports to HR Division)…"
      />
      <SingleRoleEditor
        idPrefix="worker"
        title="Worker message (KADW)"
        badgeText="Worker · KADW"
        badgeTone="green"
        recipientCount={workerCount}
        value={workerMessage}
        onChange={onWorkerChange}
        tags={tags}
        templates={workerTemplates || templates}
        onSaveTemplate={onSaveTemplate}
        onResetTemplate={onResetTemplate}
        disabled={disabled}
        placeholder="Write message for Worker (ID prefix: KADW)…"
      />
    </div>
  );
}
