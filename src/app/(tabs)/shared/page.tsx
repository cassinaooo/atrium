import { SharedProvider } from "@/context/SharedContext";
import SharedList from "@/components/SharedList";

// "Shared with me". Shell provided by `(tabs)/layout.tsx`.
export default function SharedPage() {
  return (
    <SharedProvider>
      <div className="flex-1 max-w-2xl w-full mx-auto">
        <SharedList />
      </div>
    </SharedProvider>
  );
}
