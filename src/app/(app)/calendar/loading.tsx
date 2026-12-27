export default function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading the team calendar">
      <div className="skeleton mb-2 h-7 w-48 rounded" />
      <div className="skeleton mb-6 h-4 w-full max-w-xl rounded" />
      <div className="skeleton mb-3 h-14 rounded-lg" />
      <div className="hidden grid-cols-7 gap-1 md:grid">
        {Array.from({ length: 35 }).map((_, i) => (
          <div key={i} className="skeleton h-24 rounded" />
        ))}
      </div>
      <div className="space-y-2 md:hidden">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="skeleton h-16 rounded-lg" />
        ))}
      </div>
    </div>
  );
}
