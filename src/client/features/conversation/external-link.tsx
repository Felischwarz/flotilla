import type { ComponentProps } from 'react';

/** A link from a message. It opens in a new tab so the dashboard stays where it is. */
export function ExternalLink(props: ComponentProps<'a'>) {
  return <a {...props} target="_blank" rel="noopener noreferrer" />;
}
