import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

const plugins = [remarkGfm];

/** A message's markdown, as React elements. Links open in a new tab. */
export function Markdown({ children }: { children: string }) {
  return (
    <div className="prose-flotilla">
      <ReactMarkdown remarkPlugins={plugins} components={{ a: (props) => <a {...props} target="_blank" rel="noopener noreferrer" /> }}>
        {children}
      </ReactMarkdown>
    </div>
  );
}
