import React from "react";

function unescapeMarkdown(text: string): string {
  return text.replace(/\\([*_`~|\\])/g, "$1");
}

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  // Handle literal <br> / <br/> tags LLMs occasionally emit inside table cells safely.
  const lineParts = text.split(/<br\s*\/?>/i);
  if (lineParts.length > 1) {
    const nodes: React.ReactNode[] = [];
    lineParts.forEach((part, idx) => {
      if (idx > 0) nodes.push(<br key={`${keyPrefix}-br-${idx}`} />);
      nodes.push(...renderInlineSegment(part, `${keyPrefix}-lp-${idx}`));
    });
    return nodes;
  }
  return renderInlineSegment(text, keyPrefix);
}

function renderInlineSegment(text: string, keyPrefix: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const regex =
    /(\*\*\*[^*]+\*\*\*|(?<!\\)\*\*[^*]+(?<!\\)\*\*|(?<!\\)\*[^*]+(?<!\\)\*|`[^`]+`|~~[^~]+~~)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(unescapeMarkdown(text.slice(lastIndex, match.index)));
    }
    const token = match[0];
    if (token.startsWith("***") && token.endsWith("***")) {
      parts.push(
        <strong key={`${keyPrefix}-bi-${idx++}`}>
          <em>{unescapeMarkdown(token.slice(3, -3))}</em>
        </strong>
      );
    } else if (token.startsWith("**") && token.endsWith("**")) {
      parts.push(
        <strong key={`${keyPrefix}-b-${idx++}`}>
          {unescapeMarkdown(token.slice(2, -2))}
        </strong>
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      parts.push(
        <em key={`${keyPrefix}-i-${idx++}`}>
          {unescapeMarkdown(token.slice(1, -1))}
        </em>
      );
    } else if (token.startsWith("~~") && token.endsWith("~~")) {
      parts.push(
        <del key={`${keyPrefix}-s-${idx++}`}>
          {unescapeMarkdown(token.slice(2, -2))}
        </del>
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      parts.push(
        <code key={`${keyPrefix}-c-${idx++}`} className="inline-code">
          {token.slice(1, -1)}
        </code>
      );
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    parts.push(unescapeMarkdown(text.slice(lastIndex)));
  }
  return parts;
}

function isTableRow(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.includes("|");
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("-") || !trimmed.includes("|")) return false;
  const cells = parseTableCells(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function parseTableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  // Split on unescaped '|' only.
  return trimmed
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim());
}

export function MarkdownText({ content }: { content: string }) {
  const lines = content.split("\n");
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (!trimmed) {
      blocks.push(<div key={`sp-${i}`} className="md-spacer" />);
      i++;
      continue;
    }

    // Fenced code block (```...```)
    if (trimmed.startsWith("```")) {
      const codeLines: string[] = [];
      let c = i + 1;
      while (c < lines.length && !(lines[c] ?? "").trim().startsWith("```")) {
        codeLines.push(lines[c] ?? "");
        c++;
      }
      blocks.push(
        <pre key={`code-${i}`} className="md-code-block">
          <code>{codeLines.join("\n")}</code>
        </pre>
      );
      i = c + 1;
      continue;
    }

    // Markdown table block (header row + separator row + 0+ body rows)
    const nextLine = lines[i + 1] ?? "";
    if (isTableRow(trimmed) && isTableSeparator(nextLine)) {
      const headers = parseTableCells(trimmed);
      const rows: string[][] = [];
      let r = i + 2;
      while (r < lines.length && isTableRow(lines[r] ?? "")) {
        rows.push(parseTableCells(lines[r] ?? ""));
        r++;
      }

      blocks.push(
        <div key={`tbl-${i}`} className="md-table-wrap">
          <table className="md-table">
            <thead>
              <tr>
                {headers.map((header, hi) => (
                  <th key={`th-${i}-${hi}`}>
                    {renderInline(header, `th-${i}-${hi}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={`tr-${i}-${ri}`}>
                  {headers.map((_, ci) => (
                    <td key={`td-${i}-${ri}-${ci}`}>
                      {renderInline(row[ci] ?? "", `td-${i}-${ri}-${ci}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );

      i = r;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="md-hr" />);
      i++;
      continue;
    }

    // Headings
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.*)$/);
    if (headingMatch) {
      const level = Math.min(headingMatch[1]?.length ?? 3, 3);
      const text = headingMatch[2] ?? "";
      blocks.push(
        <div key={`hd-${i}`} className={`md-heading md-heading--h${level}`}>
          {renderInline(text, `hd-${i}`)}
        </div>
      );
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith("> ")) {
      blocks.push(
        <blockquote key={`q-${i}`} className="md-quote">
          {renderInline(trimmed.slice(2), `q-${i}`)}
        </blockquote>
      );
      i++;
      continue;
    }

    // Bullet item (preserve indentation for nested lists)
    const indentSpaces = line.match(/^(\s*)/)?.[1]?.length ?? 0;
    if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
      blocks.push(
        <div
          key={`b-${i}`}
          className="md-bullet"
          style={indentSpaces >= 2 ? { marginLeft: Math.min(indentSpaces, 8) * 6 } : undefined}
        >
          <span className="md-dot">•</span>
          <span>{renderInline(trimmed.slice(2), `b-${i}`)}</span>
        </div>
      );
      i++;
      continue;
    }

    // Numbered item
    const numbered = trimmed.match(/^(\d+)\.\s+(.*)$/);
    if (numbered) {
      blocks.push(
        <div
          key={`n-${i}`}
          className="md-numbered"
          style={indentSpaces >= 2 ? { marginLeft: Math.min(indentSpaces, 8) * 6 } : undefined}
        >
          <span className="md-num">{numbered[1]}.</span>
          <span>{renderInline(numbered[2] ?? "", `n-${i}`)}</span>
        </div>
      );
      i++;
      continue;
    }

    blocks.push(
      <p key={`p-${i}`} className="md-paragraph">
        {renderInline(line, `p-${i}`)}
      </p>
    );
    i++;
  }

  return <div className="md-content">{blocks}</div>;
}
