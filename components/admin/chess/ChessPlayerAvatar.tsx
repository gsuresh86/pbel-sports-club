'use client';

import { useState } from 'react';
import { getInitials, cn } from '@/lib/utils';

interface ChessPlayerAvatarProps {
  name: string;
  photoUrl?: string | null;
  size?: 'sm' | 'md';
  className?: string;
}

/** Circular player photo with initials fallback for chess list + board cards. */
export function ChessPlayerAvatar({
  name,
  photoUrl,
  size = 'sm',
  className,
}: ChessPlayerAvatarProps) {
  const [imgError, setImgError] = useState(false);
  const initials = getInitials(name) || '?';
  const showPhoto = !!photoUrl && !imgError;
  const dim = size === 'md' ? 'h-10 w-10 text-xs' : 'h-8 w-8 text-[10px]';

  return (
    <div
      className={cn(
        'relative shrink-0 overflow-hidden rounded-full bg-slate-700 text-white',
        dim,
        className,
      )}
      title={name}
    >
      {showPhoto ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={photoUrl}
          alt={name}
          onError={() => setImgError(true)}
          className="h-full w-full object-cover object-top"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center font-bold">{initials}</div>
      )}
    </div>
  );
}
