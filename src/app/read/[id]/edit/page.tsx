"use client";

import React, { use } from "react";
import { Editor } from "@/app/_components/Editor";

export default function EditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <Editor id={id} />;
}
