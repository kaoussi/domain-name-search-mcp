#!/usr/bin/env bun
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const PORKBUN_API_URL = "https://api.porkbun.com/api/json/v3";

interface PorkbunCheckResponse {
  status: string;
  domain?: string;
  available?: boolean;
  pricing?: {
    registration: string;
    renewal: string;
    transfer: string;
  };
  message?: string;
}

interface DomainCheckResult {
  domain: string;
  available: boolean;
  pricing?: {
    registration: string;
    renewal: string;
  };
  error?: string;
}

async function checkDomainAvailability(
  domain: string,
): Promise<DomainCheckResult> {
  const apiKey = process.env.PORKBUN_API_KEY;
  const secretKey = process.env.PORKBUN_SECRET_KEY;

  if (!apiKey || !secretKey) {
    return {
      domain,
      available: false,
      error:
        "PORKBUN_API_KEY and PORKBUN_SECRET_KEY environment variables are required",
    };
  }

  try {
    const response = await fetch(
      `${PORKBUN_API_URL}/domain/checkDomain/${domain}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apikey: apiKey,
          secretapikey: secretKey,
        }),
      },
    );

    const data = (await response.json()) as PorkbunCheckResponse;

    if (data.status === "SUCCESS") {
      return {
        domain,
        available: data.available ?? false,
        pricing: data.pricing
          ? {
              registration: data.pricing.registration,
              renewal: data.pricing.renewal,
            }
          : undefined,
      };
    } else {
      return {
        domain,
        available: false,
        error: data.message || "Unknown error from Porkbun API",
      };
    }
  } catch (error) {
    return {
      domain,
      available: false,
      error: error instanceof Error ? error.message : "Network error",
    };
  }
}

// Create the MCP server
const server = new McpServer({
  name: "domain-search",
  version: "1.0.0",
});

// Tool: Check single domain availability
server.tool(
  "check_domain",
  "Check if a single .com domain is available for registration. Returns availability status and pricing.",
  {
    domain: z
      .string()
      .describe(
        "The domain name to check (e.g., 'mybusiness.com' or just 'mybusiness')",
      ),
  },
  async ({ domain }) => {
    // Ensure .com extension
    const normalizedDomain = domain.toLowerCase().endsWith(".com")
      ? domain.toLowerCase()
      : `${domain.toLowerCase()}.com`;

    const result = await checkDomainAvailability(normalizedDomain);

    let text = `Domain: ${result.domain}\n`;
    text += `Available: ${result.available ? "YES" : "NO"}\n`;

    if (result.pricing) {
      text += `Registration Price: $${result.pricing.registration}\n`;
      text += `Renewal Price: $${result.pricing.renewal}\n`;
    }

    if (result.error) {
      text += `Error: ${result.error}\n`;
    }

    return {
      content: [{ type: "text", text }],
    };
  },
);

// Tool: Check multiple domains at once
server.tool(
  "check_domains_bulk",
  "Check availability of multiple .com domains at once. Useful for checking variations of a business name.",
  {
    domains: z
      .array(z.string())
      .describe(
        "Array of domain names to check (e.g., ['mybusiness', 'my-business', 'mybiz'])",
      ),
  },
  async ({ domains }) => {
    const results: DomainCheckResult[] = [];

    // Check domains sequentially to respect rate limits
    for (const domain of domains) {
      const normalizedDomain = domain.toLowerCase().endsWith(".com")
        ? domain.toLowerCase()
        : `${domain.toLowerCase()}.com`;

      const result = await checkDomainAvailability(normalizedDomain);
      results.push(result);

      // Small delay to respect rate limits
      await new Promise((resolve) => setTimeout(resolve, 300));
    }

    const available = results.filter((r) => r.available);
    const unavailable = results.filter((r) => !r.available && !r.error);
    const errors = results.filter((r) => r.error);

    let text = `## Domain Availability Report\n\n`;
    text += `Checked ${results.length} domains\n\n`;

    if (available.length > 0) {
      text += `### Available (${available.length})\n`;
      for (const r of available) {
        text += `- ${r.domain}`;
        if (r.pricing) {
          text += ` - $${r.pricing.registration}/year`;
        }
        text += `\n`;
      }
      text += `\n`;
    }

    if (unavailable.length > 0) {
      text += `### Taken (${unavailable.length})\n`;
      for (const r of unavailable) {
        text += `- ${r.domain}\n`;
      }
      text += `\n`;
    }

    if (errors.length > 0) {
      text += `### Errors (${errors.length})\n`;
      for (const r of errors) {
        text += `- ${r.domain}: ${r.error}\n`;
      }
    }

    return {
      content: [{ type: "text", text }],
    };
  },
);

// Tool: Generate and check domain suggestions based on keywords
server.tool(
  "suggest_domains",
  "Generate domain name variations from keywords and check their availability. Provide business-related keywords and get creative .com suggestions.",
  {
    keywords: z
      .array(z.string())
      .describe(
        "Keywords related to your business (e.g., ['tech', 'solutions', 'cloud'])",
      ),
    prefixes: z
      .array(z.string())
      .optional()
      .describe("Optional prefixes to try (e.g., ['get', 'try', 'use', 'go'])"),
    suffixes: z
      .array(z.string())
      .optional()
      .describe(
        "Optional suffixes to try (e.g., ['hq', 'app', 'io', 'hub', 'labs'])",
      ),
  },
  async ({ keywords, prefixes = [], suffixes = [] }) => {
    const suggestions = new Set<string>();

    // Default prefixes and suffixes if none provided
    const defaultPrefixes = ["get", "try", "use", "go", "my", "the"];
    const defaultSuffixes = ["hq", "app", "hub", "labs", "now", "co"];

    const allPrefixes = prefixes.length > 0 ? prefixes : defaultPrefixes;
    const allSuffixes = suffixes.length > 0 ? suffixes : defaultSuffixes;

    // Generate variations
    for (const keyword of keywords) {
      const clean = keyword.toLowerCase().replace(/[^a-z0-9]/g, "");

      // Base keyword
      suggestions.add(clean);

      // With prefixes
      for (const prefix of allPrefixes) {
        suggestions.add(`${prefix}${clean}`);
      }

      // With suffixes
      for (const suffix of allSuffixes) {
        suggestions.add(`${clean}${suffix}`);
      }
    }

    // Combine keywords
    if (keywords.length >= 2) {
      for (let i = 0; i < keywords.length; i++) {
        for (let j = 0; j < keywords.length; j++) {
          if (i !== j) {
            const k1 = keywords[i].toLowerCase().replace(/[^a-z0-9]/g, "");
            const k2 = keywords[j].toLowerCase().replace(/[^a-z0-9]/g, "");
            suggestions.add(`${k1}${k2}`);
          }
        }
      }
    }

    // Check availability for all suggestions (limit to 20 to respect rate limits)
    const domainsToCheck = Array.from(suggestions).slice(0, 20);
    const results: DomainCheckResult[] = [];

    for (const domain of domainsToCheck) {
      const result = await checkDomainAvailability(`${domain}.com`);
      results.push(result);
      await new Promise((resolve) => setTimeout(resolve, 300));
    }

    const available = results.filter((r) => r.available);

    let text = `## Domain Suggestions for: ${keywords.join(", ")}\n\n`;
    text += `Generated ${suggestions.size} variations, checked ${domainsToCheck.length}\n\n`;

    if (available.length > 0) {
      text += `### Available Domains (${available.length})\n`;
      for (const r of available) {
        text += `- **${r.domain}**`;
        if (r.pricing) {
          text += ` - $${r.pricing.registration}/year`;
        }
        text += `\n`;
      }
    } else {
      text += `### No available domains found\n`;
      text += `Try different keywords or variations.\n`;
    }

    text += `\n### All Checked Domains\n`;
    for (const r of results) {
      const status = r.error ? "error" : r.available ? "available" : "taken";
      text += `- ${r.domain}: ${status}\n`;
    }

    return {
      content: [{ type: "text", text }],
    };
  },
);

// Start the server
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Domain Search MCP Server running on stdio");
}

main().catch(console.error);
