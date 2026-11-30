'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

export default function IndexPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/overview/');
  }, [router]);

  return (
    <main className="flex min-h-screen items-center justify-center text-sm text-[#5b645e]">
      正在进入 LIBERTY OS 管理工作台...
    </main>
  );
}
