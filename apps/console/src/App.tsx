import { NUBSTACK_VERSION, type VaultPosture } from "@nubstack/core";
import { Button, Card, CardTitle } from "@repo/ui";
import { useState } from "react";

const POSTURES: readonly VaultPosture[] = ["OpenVault", "Compartments", "Paranoid"];

export function App() {
  const [posture, setPosture] = useState<VaultPosture>("Compartments");

  return (
    <main className="mx-auto flex max-w-md flex-col gap-6 p-6">
      <h1 className="text-2xl font-semibold">Nub Stack Console</h1>
      <Card>
        <CardTitle>Vault Posture</CardTitle>
        <output aria-label="Active posture" className="text-sm text-muted-foreground">
          {posture} · Core v{NUBSTACK_VERSION}
        </output>
        <div className="flex flex-wrap gap-2">
          {POSTURES.map((candidate) => (
            <Button
              key={candidate}
              type="button"
              variant={posture === candidate ? "primary" : "outline"}
              onClick={() => setPosture(candidate)}
            >
              {candidate}
            </Button>
          ))}
        </div>
      </Card>
    </main>
  );
}
