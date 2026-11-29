"use client";

import { use } from "react";
import CollectionEditorForm from "../_components/CollectionEditorForm";

type Props = {
  params: Promise<{ collectionId: string }>;
};

export default function EditCollectionPage({ params }: Props) {
  const { collectionId } = use(params);
  const id = Number(collectionId);

  if (!Number.isFinite(id) || id <= 0) {
    return (
      <div className="rounded-2xl border border-[#fb7185]/25 bg-[#fb7185]/10 px-4 py-3 text-sm text-[#fecdd3]" dir="rtl">
        شناسه کالکشن نامعتبر است.
      </div>
    );
  }

  return <CollectionEditorForm mode="edit" collectionId={id} />;
}
