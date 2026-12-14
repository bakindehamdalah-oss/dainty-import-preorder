import type { Metadata } from 'next';
import StorefrontPage from './Storefront';
import { absoluteUrl } from '../lib/seo';

export const metadata: Metadata = {
  alternates: { canonical: absoluteUrl('/') },
};

export default function HomePage() {
  return <StorefrontPage />;
}
