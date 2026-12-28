/**
 * Renders structured Markdown-like text strictly as safe React elements
 * without raw HTML injection (zero dangerouslySetInnerHTML).
 */
function renderInlineBold(text, keyPrefix) {
  const parts = String(text || "").split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={`${keyPrefix}-b-${idx}`} className="font-semibold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <span key={`${keyPrefix}-t-${idx}`}>{part}</span>;
  });
}

export default function SafeFormattedText({ text = "" }) {
  const normalized = String(text || "").replace(/\r\n/g, "\n").trim();
  if (!normalized) return null;

  const blocks = normalized.split(/\n{2,}/);

  return (
    <div className="space-y-3 text-sm leading-relaxed text-slate-800">
      {blocks.map((block, blockIdx) => {
        const lines = block
          .split("\n")
          .map((l) => l.trimEnd())
          .filter((l) => l.trim().length > 0);

        if (lines.length === 0) return null;

        // Pure heading + optional body lines
        if (/^#{1,3}\s+/.test(lines[0])) {
          const headingText = lines[0].replace(/^#{1,3}\s+/, "");
          const rest = lines.slice(1);
          return (
            <div key={`blk-${blockIdx}`} className="space-y-1.5">
              <h4 className="text-sm font-bold tracking-tight text-slate-900">
                {renderInlineBold(headingText, `h-${blockIdx}`)}
              </h4>
              {rest.length > 0 && (
                <p className="whitespace-pre-wrap">
                  {renderInlineBold(rest.join("\n"), `hp-${blockIdx}`)}
                </p>
              )}
            </div>
          );
        }

        const isUnorderedList = lines.every((l) => /^[-*]\s+/.test(l.trim()));
        if (isUnorderedList) {
          return (
            <ul
              key={`blk-${blockIdx}`}
              className="list-disc space-y-1 pl-5 text-slate-700"
            >
              {lines.map((line, li) => (
                <li key={`ul-${blockIdx}-${li}`}>
                  {renderInlineBold(line.trim().replace(/^[-*]\s+/, ""), `ul-${blockIdx}-${li}`)}
                </li>
              ))}
            </ul>
          );
        }

        const isOrderedList = lines.every((l) => /^\d+[.)]\s+/.test(l.trim()));
        if (isOrderedList) {
          return (
            <ol
              key={`blk-${blockIdx}`}
              className="list-decimal space-y-1 pl-5 text-slate-700"
            >
              {lines.map((line, li) => (
                <li key={`ol-${blockIdx}-${li}`}>
                  {renderInlineBold(
                    line.trim().replace(/^\d+[.)]\s+/, ""),
                    `ol-${blockIdx}-${li}`
                  )}
                </li>
              ))}
            </ol>
          );
        }

        return (
          <p key={`blk-${blockIdx}`} className="whitespace-pre-wrap">
            {renderInlineBold(lines.join("\n"), `p-${blockIdx}`)}
          </p>
        );
      })}
    </div>
  );
}
