import { Fragment, type ReactNode } from 'react';

/**
 * Rendu Markdown minimal et sûr (aucun HTML injecté) : titres, listes, cases à cocher,
 * citations, tableaux, blocs de code, gras, italique, code et liens.
 * `links={false}` : les liens s'affichent en texte (une réponse d'IA peut inventer une adresse).
 */
export function Markdown({ source, links = true }: { source: string; links?: boolean }) {
  const inline = (text: string) => inlineWith(text, links);
  const lines = source.split('\n');
  const out: ReactNode[] = [];
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.startsWith('```')) {
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i]!.startsWith('```'); i++) body.push(lines[i]!);
      i++;
      out.push(<pre key={key++} tabIndex={0}><code>{body.join('\n')}</code></pre>);
      continue;
    }
    const h = /^(#{1,3}) (.*)$/.exec(line);
    if (h) {
      const Tag = (['h2', 'h3', 'h4'] as const)[h[1]!.length - 1]!;
      out.push(<Tag key={key++}>{inline(h[2]!)}</Tag>);
      i++;
      continue;
    }
    if (line.startsWith('|')) {
      const rows: string[][] = [];
      for (; i < lines.length && lines[i]!.startsWith('|'); i++) {
        if (/^\|[\s|:-]+\|$/.test(lines[i]!)) continue;
        rows.push(lines[i]!.slice(1, -1).split('|').map((c) => c.trim()));
      }
      const [head, ...body] = rows;
      out.push(
        <table key={key++}>
          <thead><tr>{head?.map((c, j) => <th key={j}>{inline(c)}</th>)}</tr></thead>
          <tbody>{body.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k}>{inline(c)}</td>)}</tr>)}</tbody>
        </table>,
      );
      continue;
    }
    if (/^(- |\d+\. )/.test(line)) {
      const ordered = /^\d+\. /.test(line);
      const items: string[] = [];
      for (; i < lines.length && /^(- |\d+\. )/.test(lines[i]!); i++) items.push(lines[i]!.replace(/^(- |\d+\. )/, ''));
      const List = ordered ? 'ol' : 'ul';
      // « 1. … » puis une sous-liste, puis « 2. … » : la numérotation continue.
      const start = ordered ? { start: Number.parseInt(line, 10) } : {};
      out.push(
        <List key={key++} {...start}>
          {items.map((it, j) => {
            const box = /^\[( |x)\] (.*)$/.exec(it);
            return <li key={j} className={box ? 'check' : undefined}>{box ? <label><input type="checkbox" defaultChecked={box[1] === 'x'} /> <span>{inline(box[2]!)}</span></label> : inline(it)}</li>;
          })}
        </List>,
      );
      continue;
    }
    if (line.startsWith('> ')) out.push(<blockquote key={key++}>{inline(line.slice(2))}</blockquote>);
    else if (line === '---') out.push(<hr key={key++} />);
    else if (line.trim()) out.push(<p key={key++}>{inline(line)}</p>);
    i++;
  }
  return <div className="markdown">{out}</div>;
}

function inlineWith(text: string, links: boolean): ReactNode {
  const parts: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|_[^_]+_|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  let k = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) parts.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith('**')) parts.push(<strong key={k++}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith('_')) parts.push(<em key={k++}>{t.slice(1, -1)}</em>);
    else if (t.startsWith('`')) parts.push(<code key={k++}>{t.slice(1, -1)}</code>);
    else {
      const [, label, url] = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(t)!;
      if (!links) {
        parts.push(`${label} (${url})`);
        last = m.index! + t.length;
        continue;
      }
      const safe = /^https?:\/\//.test(url!) ? url : undefined;
      parts.push(<a key={k++} href={safe} target="_blank" rel="noreferrer noopener">{label}</a>);
    }
    last = m.index! + t.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <Fragment>{parts}</Fragment>;
}
