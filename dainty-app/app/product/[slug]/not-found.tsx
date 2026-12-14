import Link from 'next/link';

export default function ProductNotFound() {
  return (
    <main className="mx-auto flex min-h-[60vh] w-full max-w-md flex-col items-center justify-center gap-3 px-6 text-center">
      <h1 className="text-lg font-bold text-stone-900">This item is no longer available</h1>
      <p className="text-sm text-stone-500">It may have been removed from the Dainty Import preorder catalogue.</p>
      <Link
        href="/"
        className="mt-2 inline-flex items-center rounded-xl bg-[#fa9d26] px-4 py-2 text-sm font-bold text-white hover:bg-[#e88f1c]"
      >
        Browse the store
      </Link>
    </main>
  );
}
