import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Shop our Instagram | Dainty Import',
  description: 'Tap any post from our Instagram to open that item on the Dainty Import store.',
};

export default function ShopLayout({ children }: { children: React.ReactNode }) {
  return children;
}
