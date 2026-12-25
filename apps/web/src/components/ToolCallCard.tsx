import { useState } from "react";
import type { ToolCallLog } from "../types";

function formatCompact(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function ToolCallCard({ call }: { call: ToolCallLog }) {
  const [expanded, setExpanded] = useState(false);

  const statusLabel =
    call.status === "running"
      ? "Running"
      : call.status === "error"
      ? "Error"
      : "OK";

  return (
    <div className={`tool-card tool-card--${call.status}`}>
      <button
        type="button"
        className="tool-card__header"
        onClick={() => setExpanded((prev) => !prev)}
      >
        <span className="tool-card__left">
          <span className={`tool-dot tool-dot--${call.status}`} />
          <code className="tool-card__name">{call.name}</code>
          <span className="tool-card__badge">{statusLabel}</span>
        </span>
        <span className="tool-card__right">
          {call.duration_ms !== undefined && (
            <span className="tool-card__latency">{call.duration_ms}ms</span>
          )}
          <span className="tool-card__chevron">{expanded ? "▲" : "▼"}</span>
        </span>
      </button>
      {expanded && (
        <div className="tool-card__body">
          <div className="tool-card__section">
            <div className="tool-card__label">Arguments</div>
            <pre className="tool-card__pre">{formatCompact(call.args)}</pre>
          </div>
          {call.output !== undefined && (
            <div className="tool-card__section">
              <div className="tool-card__label">Output</div>
              <pre className="tool-card__pre tool-card__pre--output">
                {formatCompact(call.output)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
