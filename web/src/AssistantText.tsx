import type { ReactNode } from "react";

// Copied from Regnio. Shows an answer from the agent. Models write light Markdown, so the few
// forms they use are laid out: bold, lists, headings and small tables.
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((piece, index) =>
    piece.startsWith("**") && piece.endsWith("**") && piece.length > 4 ? (
      <strong key={index}>{piece.slice(2, -2)}</strong>
    ) : (
      piece.replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=$|[\s).,:;!?])/g, "$1$2")
    ),
  );
}

function tableCells(line: string) {
  return line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((cell) => cell.trim());
}

export function AssistantText({ text }: { text: string }) {
  // Some models leave source markers like 【tool】 in the text.
  const lines = text.replace(/【[^】]*】/g, "").trim().split("\n");
  const blocks: ReactNode[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trimEnd();

    if (line.trim().startsWith("|")) {
      const rows: string[][] = [];
      while (index < lines.length && lines[index].trim().startsWith("|")) {
        if (!/^[\s|:-]+$/.test(lines[index])) rows.push(tableCells(lines[index]));
        index += 1;
      }
      index -= 1;
      // While an answer streams in, a table can be only its |---| line so
      // far: nothing to show yet, and nothing to break the page on.
      if (rows.length === 0) continue;
      const [head, ...body] = rows;
      blocks.push(
        <div key={blocks.length} className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border/60">
                {head.map((cell, cellIndex) => (
                  <th key={cellIndex} className="py-1 pr-3 font-semibold">
                    {inline(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {body.map((row, rowIndex) => (
                <tr key={rowIndex} className="border-b border-border/30 last:border-0">
                  {row.map((cell, cellIndex) => (
                    <td key={cellIndex} className="py-1 pr-3 align-top">
                      {inline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    const item = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push(
        <p key={blocks.length} className="font-semibold">
          {inline(heading[1])}
        </p>,
      );
    } else if (item) {
      blocks.push(
        <p key={blocks.length} className="pl-3 -indent-3">
          – {inline(item[1])}
        </p>,
      );
    } else if (line.trim() && !/^-{3,}$/.test(line.trim())) {
      blocks.push(<p key={blocks.length}>{inline(line)}</p>);
    }
  }

  return <div className="space-y-1.5">{blocks}</div>;
}
