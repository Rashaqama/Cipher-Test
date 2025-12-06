export default function Home() {
  return (
    <div className="flex items-center justify-center h-screen bg-background">
      <h1 
        className="text-4xl md:text-6xl font-bold tracking-tight text-foreground"
        data-testid="text-main-title"
      >
        Encrypted 2048 - test
      </h1>
    </div>
  );
}
