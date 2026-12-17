'use client';

import { CheckCircle2, AlertTriangle, XCircle, Sparkles } from 'lucide-react';
import type { ValidationItem } from '@/lib/campaign-validation';
import type { AndromedaReadinessReport } from '@/lib/meta-optimize/andromeda-readiness';
import { cn } from '@/lib/utils';

export function ValidationChecklist({
  items,
  loading,
  andromeda,
}: {
  items: ValidationItem[];
  loading?: boolean;
  andromeda?: AndromedaReadinessReport | null;
}) {
  if (loading) {
    return (
      <div className="meta-card p-5 animate-pulse">
        <div className="h-4 bg-gray-200 rounded w-1/3 mb-4" />
        <div className="space-y-2">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-8 bg-gray-100 rounded" />
          ))}
        </div>
      </div>
    );
  }

  const passCount = items.filter((i) => i.status === 'pass').length;
  const failCount = items.filter((i) => i.status === 'fail').length;

  return (
    <div className="space-y-4">
      {andromeda && (
        <div
          className={cn(
            'meta-card p-5 border',
            andromeda.ready
              ? 'border-emerald-200 bg-emerald-50/40'
              : andromeda.canLaunch
                ? 'border-amber-200 bg-amber-50/40'
                : 'border-red-200 bg-red-50/40'
          )}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-1.5 text-sm font-semibold">
                <Sparkles className="w-4 h-4 text-[var(--meta-blue)]" />
                Andromeda readiness
              </div>
              <p className="text-3xl font-extrabold tracking-tight mt-1">
                {andromeda.score}
                <span className="text-sm font-semibold text-[var(--muted)] ml-2">
                  Grade {andromeda.grade}
                </span>
              </p>
              <p className="text-xs text-[var(--muted)] mt-1 max-w-md">{andromeda.summary}</p>
            </div>
            <span
              className={cn(
                'text-xs font-semibold rounded-lg px-2.5 py-1',
                andromeda.ready
                  ? 'bg-emerald-100 text-emerald-800'
                  : andromeda.canLaunch
                    ? 'bg-amber-100 text-amber-900'
                    : 'bg-red-100 text-red-800'
              )}
            >
              {andromeda.ready
                ? 'Ready'
                : andromeda.canLaunch
                  ? 'Warn — can still create'
                  : 'Blocked'}
            </span>
          </div>
          {(andromeda.hardBlockers.length > 0 || andromeda.recommendations.length > 0) && (
            <ul className="mt-3 text-xs space-y-1 text-[var(--muted)]">
              {andromeda.hardBlockers.slice(0, 3).map((b) => (
                <li key={b} className="text-red-700">
                  • {b}
                </li>
              ))}
              {!andromeda.hardBlockers.length &&
                andromeda.recommendations.slice(0, 3).map((r) => <li key={r}>• {r}</li>)}
            </ul>
          )}
        </div>
      )}

      <div className="meta-card p-5">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-semibold text-[var(--foreground)]">Pre-launch checklist</h3>
          <span className="text-xs text-[var(--muted)]">
            {passCount}/{items.length} passed
            {failCount > 0 && (
              <span className="text-[var(--danger)] ml-1">· {failCount} blocking</span>
            )}
          </span>
        </div>
        <ul className="space-y-2">
          {items.map((item) => (
            <li
              key={item.id}
              className={cn(
                'flex items-start gap-2.5 text-sm rounded-lg px-3 py-2',
                item.status === 'pass' && 'bg-green-50',
                item.status === 'warn' && 'bg-amber-50',
                item.status === 'fail' && 'bg-red-50'
              )}
            >
              {item.status === 'pass' && (
                <CheckCircle2 className="w-4 h-4 text-[var(--meta-green)] shrink-0 mt-0.5" />
              )}
              {item.status === 'warn' && (
                <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              )}
              {item.status === 'fail' && (
                <XCircle className="w-4 h-4 text-[var(--danger)] shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <p className="font-medium text-[var(--foreground)]">{item.label}</p>
                <p className="text-xs text-[var(--muted)] mt-0.5">{item.message}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
