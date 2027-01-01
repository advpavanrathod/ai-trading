import { Component, type ErrorInfo, type ReactNode } from "react";

interface ErrorBoundaryProps {
  children: ReactNode;
  name?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: "",
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || "Unexpected rendering error.",
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    const label = this.props.name ? ` [${this.props.name}]` : "";
    console.error(`[ErrorBoundary]${label} Caught rendering error:`, error, info.componentStack);
  }

  private handleReset = (): void => {
    this.setState({
      hasError: false,
      errorMessage: "",
    });
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const panelLabel = this.props.name ?? "Panel";

    return (
      <div
        role="alert"
        style={{
          padding: "14px 16px",
          borderRadius: 10,
          border: "1px solid #dc3545",
          backgroundColor: "#231417",
          color: "#f8d7da",
          fontFamily: "system-ui, sans-serif",
          display: "flex",
          flexDirection: "column",
          gap: 8,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <strong style={{ fontSize: 13 }}>
            {panelLabel} encountered an error
          </strong>
          <button
            type="button"
            onClick={this.handleReset}
            style={{
              padding: "4px 10px",
              fontSize: 12,
              fontWeight: 600,
              borderRadius: 6,
              border: "1px solid #ea868f",
              backgroundColor: "#3a1b20",
              color: "#fff5f5",
              cursor: "pointer",
            }}
          >
            Reload Panel
          </button>
        </div>
        <div
          style={{
            fontSize: 12,
            color: "#f1aeb5",
            wordBreak: "break-word",
          }}
        >
          {this.state.errorMessage}
        </div>
      </div>
    );
  }
}
