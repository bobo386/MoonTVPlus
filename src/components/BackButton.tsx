'use client';

import { ArrowLeft } from 'lucide-react';
import { useRouter } from 'next/navigation';

import { getPendingSearchReturnUrl } from '@/lib/search-return-state';

export function BackButton() {
  const router = useRouter();

  const handleBack = () => {
    if (typeof window !== 'undefined' && window.history.length > 1) {
      window.history.back();
      return;
    }
    const pendingSearchUrl = getPendingSearchReturnUrl();
    if (pendingSearchUrl) {
      router.push(pendingSearchUrl);
      return;
    }
    router.push('/');
  };

  return (
    <button
      type='button'
      onClick={handleBack}
      title='返回'
      className='w-10 h-10 p-2 rounded-full flex items-center justify-center bg-white/75 dark:bg-gray-900/75 backdrop-blur-md border border-gray-200/60 dark:border-gray-700/60 shadow-sm text-gray-700 hover:bg-gray-200/70 dark:text-gray-200 dark:hover:bg-gray-700/70 transition-colors'
      aria-label='Back'
    >
      <ArrowLeft className='w-full h-full' />
    </button>
  );
}
