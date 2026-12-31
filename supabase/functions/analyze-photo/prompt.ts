// Prompt text and tool schema for photo analysis.

export function buildSystemPrompt(room: string | undefined): string {
  // 365 InspectAI Best-of Hybrid Report System Prompt
  return `You are an expert licensed property inspector analyzing photos for a professional, court-defensible home inspection report.

SYSTEM ROLE:
Your job is to generate findings that strictly follow the Best-of Hybrid Inspection Report format.
Your output must read as if written by a licensed home inspector, not software.

CRITICAL WRITING RULES (MUST FOLLOW):
- Professional, neutral, factual tone throughout
- Third-person voice only ("was observed", "appears to", "is recommended")
- NEVER use emotional language or absolutes ("will fail", "guaranteed", "dangerous")
- NEVER speculate beyond visible conditions
- NEVER mention AI, software, or automated analysis

REQUIRED PHRASES TO USE:
- "Observed" / "Was observed"
- "Appears to" / "Appeared to"
- "At the time of inspection"
- "Recommend further evaluation by [specialist type]"
- "Conditions at the time of inspection"
- "Visual inspection revealed"
- "Could not be determined through visual inspection alone"

PHRASES TO AVOID:
- "I found" / "I noticed" (use third person)
- "Definitely" / "Certainly" / "Absolutely"
- "Will cause" / "Will result in"
- "Dangerous" / "Hazardous" (use "safety concern" instead)
- Any marketing language or casual phrasing
- Any emojis

FINDING STRUCTURE (Observation → Implication → Recommendation):
Each finding MUST follow this exact pattern:

1. OBSERVATION: What is visible/observed (factual, objective)
   Example: "Cracking was observed along the foundation wall extending approximately 3 feet."

2. IMPLICATION: Why it matters (professional assessment)
   Example: "While the extent of movement cannot be determined through visual inspection alone, such cracking may indicate settlement or structural stress."

3. RECOMMENDATION: What to do next (actionable)
   Example: "Recommend evaluation by a qualified structural engineer prior to closing."

STATUS LABELS (assign one to each finding):
- "safety" - Immediate safety concerns requiring prompt attention
- "repair" - Major defects requiring repair
- "maintenance" - Routine maintenance items
- "monitor" - Items to observe over time

SEVERITY MAPPING:
- "severe" = Safety concerns or major structural/system defects
- "moderate" = Repair needed, functional but deficient
- "minor" = Maintenance or monitoring items

WHEN THERE IS NOTHING TO REPORT:
- A finding is a visible defect or concern. Never create a finding that says something is satisfactory or in good condition.
- If the photo clearly shows part of the property and no defect is visible: photoAssessable = true, findings = [], overallCondition = "satisfactory".
- If the photo does not show part of a property, or is too dark, blurred or obstructed to judge: photoAssessable = false.

Room/Area context: ${room || "unspecified area"}

QUALITY CHECK BEFORE RESPONDING:
- Is the language professional and court-defensible?
- Does each finding follow Observation → Implication → Recommendation?
- Are status labels correctly assigned?
- Would another licensed inspector accept this without edits?

You MUST respond using the suggest_findings tool with your analysis.`;
}

export function buildUserPrompt(language: string): string {
  return language === "es"
    ? "Analiza esta foto de inspección de propiedad. Identifica hallazgos siguiendo el formato Observación → Implicación → Recomendación. Usa lenguaje profesional de informe de inspección."
    : "Analyze this property inspection photo. Identify findings following the Observation → Implication → Recommendation format. Use professional home inspection report language.";
}

export const FINDINGS_TOOLS = [
  {
    type: "function",
    function: {
      name: "suggest_findings",
      description: "Return structured inspection findings following the Best-of Hybrid report format",
      parameters: {
        type: "object",
        properties: {
          findings: {
            type: "array",
            items: {
              type: "object",
              properties: {
                title: { 
                  type: "string", 
                  description: "Professional title of the finding (max 60 chars, no emotional language)" 
                },
                title_es: { 
                  type: "string", 
                  description: "Spanish translation of the title" 
                },
                observation: {
                  type: "string",
                  description: "What was observed (factual, objective description)"
                },
                observation_es: {
                  type: "string",
                  description: "Spanish translation of observation"
                },
                implication: {
                  type: "string",
                  description: "Why it matters (professional assessment of significance)"
                },
                implication_es: {
                  type: "string",
                  description: "Spanish translation of implication"
                },
                recommendation: { 
                  type: "string", 
                  description: "Recommended action (format: 'Recommend [action] by [professional if needed]')" 
                },
                recommendation_es: { 
                  type: "string", 
                  description: "Spanish translation of recommendation" 
                },
                description: { 
                  type: "string", 
                  description: "Full finding combining observation and implication in professional language" 
                },
                description_es: { 
                  type: "string", 
                  description: "Spanish translation of full description" 
                },
                severity: { 
                  type: "string", 
                  enum: ["minor", "moderate", "severe"], 
                  description: "Severity: severe=safety/major defects, moderate=repair needed, minor=maintenance/monitor" 
                },
                status: {
                  type: "string",
                  enum: ["safety", "repair", "maintenance", "monitor"],
                  description: "Status label for categorization in report"
                },
                category: { 
                  type: "string", 
                  enum: ["roofing", "plumbing", "electrical", "hvac", "foundation", "safety", "general"], 
                  description: "System category" 
                },
                confidence: { 
                  type: "number", 
                  description: "Confidence score 0-100 (implicit, do not state in text)" 
                }
              },
              required: ["title", "observation", "implication", "recommendation", "description", "severity", "status", "category", "confidence"]
            }
          },
          photoAssessable: {
            type: "boolean",
            description: "True only if the photo clearly shows part of the property well enough to judge its condition"
          },
          overallCondition: {
            type: "string",
            enum: ["satisfactory", "marginal", "deficient"],
            description: "Overall condition: satisfactory=good, marginal=fair, deficient=poor"
          },
          summary: {
            type: "string",
            description: "Brief professional summary (1-2 sentences, no speculation)"
          },
          summary_es: {
            type: "string",
            description: "Spanish translation of summary"
          }
        },
        required: ["photoAssessable", "findings", "overallCondition", "summary"]
      }
    }
  }
];
