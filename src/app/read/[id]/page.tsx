"use client";

import React, { Suspense, use } from "react";
import { ReadingView } from "@/app/_components/ReadingView";

export default function ReadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense>
      <ReadingView id={id} />
    </Suspense>
  );
}
