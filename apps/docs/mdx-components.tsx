import defaultMdxComponents from 'fumadocs-ui/mdx';
import type { MDXComponents } from 'mdx/types';
import type { ComponentProps, ComponentType } from 'react';
import { Mermaid } from '@/components/mermaid';
import {
  OneDefinitionFigure,
  OntologyRunsFigure,
  ThreeInterfacesFigure,
  ThreeRoutesFigure,
} from '@/components/figures';
import { SOURCE_REF } from '@/lib/version';
import { onSourceRef } from '@/source-ref.mjs';

/** The same link, leading to the ref this build is made from when it names a reference page on GitHub. */
function onThisBranch<P extends { href?: string }>(Link: ComponentType<P>) {
  return function SourceRefLink(props: P) {
    return <Link {...props} href={props.href && onSourceRef(props.href, SOURCE_REF)} />;
  };
}

export function getMDXComponents(components?: MDXComponents): MDXComponents {
  return {
    ...defaultMdxComponents,
    Mermaid,
    ThreeInterfacesFigure,
    OneDefinitionFigure,
    OntologyRunsFigure,
    ThreeRoutesFigure,
    ...components,
    // Every way a page writes a link: Markdown's, which is `a`, and the card.
    a: onThisBranch((components?.a ?? defaultMdxComponents.a) as ComponentType<ComponentProps<'a'>>),
    Card: onThisBranch(defaultMdxComponents.Card),
  };
}
