import { SharedProvider } from "@/context/SharedContext";
import SharedList from "@/components/SharedList";

// Inbox (received shares). Shell provided by `(tabs)/layout.tsx`.
export default function SharedPage() {
  return (
    <SharedProvider>
      <SharedList />
    </SharedProvider>
  );
}
