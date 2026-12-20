import React from 'react';

export const DashboardSkeleton: React.FC = () => (
  <div className="space-y-5 animate-fade-in" aria-label="Загрузка обзора">
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="glass-panel rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <div className="shimmer h-3.5 w-24 rounded-md" />
            <div className="shimmer h-8 w-8 rounded-xl" />
          </div>
          <div className="shimmer mt-4 h-7 w-32 rounded-lg" />
          <div className="shimmer mt-3 h-2 w-full rounded-full" />
          <div className="shimmer mt-2.5 h-3 w-28 rounded-md" />
        </div>
      ))}
    </div>

    <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
      <div className="glass-panel rounded-2xl p-5 xl:col-span-5">
        <div className="shimmer h-5 w-40 rounded-md" />
        <div className="shimmer mx-auto mt-6 h-52 w-52 rounded-full" />
        <div className="mt-6 space-y-2.5">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="shimmer h-6 w-full rounded-lg" />
          ))}
        </div>
      </div>

      <div className="glass-panel rounded-2xl p-5 xl:col-span-7">
        <div className="flex items-center justify-between">
          <div className="shimmer h-5 w-44 rounded-md" />
          <div className="shimmer h-8 w-56 rounded-xl" />
        </div>
        <div className="shimmer mt-6 h-72 w-full rounded-xl" />
      </div>
    </div>

    <div className="glass-panel rounded-2xl p-5">
      <div className="shimmer h-5 w-48 rounded-md" />
      <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="shimmer h-20 w-full rounded-xl" />
        ))}
      </div>
    </div>
  </div>
);

export const TableSkeleton: React.FC = () => (
  <div className="glass-panel rounded-2xl p-5 animate-fade-in" aria-label="Загрузка подписок">
    <div className="flex flex-wrap gap-3">
      <div className="shimmer h-10 w-64 rounded-xl" />
      <div className="shimmer h-10 w-48 rounded-xl" />
      <div className="shimmer h-10 w-40 rounded-xl" />
    </div>
    <div className="mt-5 space-y-3">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <div key={i} className="shimmer h-16 w-full rounded-xl" />
      ))}
    </div>
  </div>
);
