import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ExternalLink } from './external-link';

const plugins = [remarkGfm];
const components: Components = { a: ExternalLink };

export function Markdown({ children }: { children: string }) {
  return (
    <div className="prose-flotilla">
      <ReactMarkdown remarkPlugins={plugins} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
}
