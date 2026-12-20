'use client';

import { ArrowLeft } from 'lucide-react';
import { useRouter } from 'next/navigation';

import { getPendingSearchReturnUrl } from '@/lib/search-return-state';

interface BackButtonProps {
  variant?: 'floating' | 'header';
}

export function BackButton({ variant = 'floating' }: BackButtonProps) {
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

  const styleClassName =
    variant === 'header'
      ? 'w-10 h-10 p-2 rounded-full flex items-center justify-center text-gray-600 hover:bg-gray-200/50 dark:text-gray-300 dark:hover:bg-gray-700/50 transition-colors'
      : 'w-10 h-10 p-2 rounded-full flex items-center justify-center bg-white/75 dark:bg-gray-900/75 backdrop-blur-md border border-gray-200/60 dark:border-gray-700/60 shadow-sm text-gray-700 hover:bg-gray-200/70 dark:text-gray-200 dark:hover:bg-gray-700/70 transition-colors';

  return (
    <button
      type='button'
      onClick={handleBack}
      title='返回'
      className={styleClassName}
      aria-label='返回'
    >
      <ArrowLeft className='w-full h-full' />
    </button>
  );
}
