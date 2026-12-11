import { useRef } from "react";
import { Plus } from "lucide-react";
import { calculateSMSStats } from "../utils/smsUtils";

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
  disabled,
}) {
  const textareaRef = useRef(null);
  const stats = calculateSMSStats(value);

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
            defaultValue=""
            onChange={(e) => {
              const found = templates.find((t) => t.id === e.target.value);
              if (found) onChange(found.text);
              e.target.value = "";
            }}
          >
            <option value="" disabled>
              Apply a preset…
            </option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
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
        disabled={disabled}
        placeholder="Write message for Worker (ID prefix: KADW)…"
      />
    </div>
  );
}
