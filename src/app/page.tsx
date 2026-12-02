import { ClientRemote } from "@/components/ClientRemote";

export default function HomePage() {
  return (
    <main className="jukebox-page flex min-h-screen flex-col bg-zinc-950 text-zinc-100">
      <ClientRemote />
    </main>
  );
}
