"use client";

import Link from "next/link";
import Header from "@/components/Header";

export default function PoliticianTrackerPage() {
  return (
    <div className="min-h-screen bg-rh-bg">
      <Header />

      <main className="mx-auto max-w-[1400px] px-8 pb-20 pt-10">
        <div className="mb-4 flex items-center gap-3">
          <Link
            href="/"
            aria-label="Back to home"
            className="text-rh-muted transition-colors hover:text-rh-text"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <path
                d="M15 18l-6-6 6-6"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </Link>
          <h1 className="text-2xl font-bold text-rh-text">Politician Tracker</h1>
        </div>
      </main>
    </div>
  );
}
