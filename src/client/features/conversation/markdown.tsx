import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

const plugins = [remarkGfm];
const components: Components = { a: (props) => <a {...props} target="_blank" rel="noopener noreferrer" /> };

/** A message's markdown, as React elements. Links open in a new tab. */
export function Markdown({ children }: { children: string }) {
  return (
    <div className="prose-flotilla">
      <ReactMarkdown remarkPlugins={plugins} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
}
