/**
 * Centralized catalog for DocuMate AI PDF tools, AI capabilities, and benefits.
 */

export const TOOL_CATEGORIES = [
  {
    id: "organization",
    name: "PDF Organization",
    description:
      "Combine, split, reorder, and structure multi-page PDF files with precision.",
    tools: [
      {
        id: "merge-pdf",
        name: "Merge PDF",
        description:
          "Combine multiple PDF files into a single, well-ordered document.",
        icon: "Layers",
        route: "/tools/merge-pdf",
        popular: true,
        accent: "blue",
      },
      {
        id: "split-pdf",
        name: "Split PDF",
        description:
          "Separate a PDF into individual pages or custom page ranges.",
        icon: "Scissors",
        route: "/tools/split-pdf",
        popular: true,
        accent: "violet",
      },
      {
        id: "organize-pdf",
        name: "Organize PDF",
        description:
          "Sort, rearrange, and structure pages inside your PDF document.",
        icon: "LayoutGrid",
        route: "/tools/organize-pdf",
        popular: true,
        accent: "blue",
      },
      {
        id: "remove-pages",
        name: "Remove Pages",
        description:
          "Select and delete unwanted pages from any PDF in seconds.",
        icon: "FileMinus",
        route: "/tools/remove-pages",
        popular: false,
        accent: "violet",
      },
      {
        id: "extract-pages",
        name: "Extract Pages",
        description:
          "Pull specific pages out of a PDF into a clean standalone file.",
        icon: "FileOutput",
        route: "/tools/extract-pages",
        popular: false,
        accent: "blue",
      },
      {
        id: "rotate-pdf",
        name: "Rotate PDF",
        description:
          "Fix sideways or upside-down PDF pages permanently in bulk.",
        icon: "RotateCw",
        route: "/tools/rotate-pdf",
        popular: true,
        accent: "violet",
      },
      {
        id: "add-page-numbers-org",
        name: "Add Page Numbers",
        description:
          "Insert clean, customizable page numbering across your document.",
        icon: "Hash",
        route: "/tools/add-page-numbers",
        popular: false,
        accent: "blue",
      },
    ],
  },
  {
    id: "compression",
    name: "PDF Compression",
    description:
      "Reduce PDF file size for faster sharing while preserving readability.",
    tools: [
      {
        id: "compress-pdf",
        name: "Compress PDF",
        description:
          "Optimize PDF file size for email and web uploads without losing clarity.",
        icon: "Minimize2",
        route: "/tools/compress-pdf",
        popular: true,
        accent: "blue",
      },
    ],
  },
  {
    id: "conversion",
    name: "PDF Conversion",
    description:
      "Convert documents and images seamlessly between PDF and Office formats.",
    tools: [
      {
        id: "pdf-to-word",
        name: "PDF to Word",
        description:
          "Turn PDF documents into editable DOCX files with layout fidelity.",
        icon: "FileText",
        route: "/tools/pdf-to-word",
        popular: true,
        accent: "blue",
      },
      {
        id: "word-to-pdf",
        name: "Word to PDF",
        description:
          "Convert DOC and DOCX documents into universally shareable PDFs.",
        icon: "FileUp",
        route: "/tools/word-to-pdf",
        popular: true,
        accent: "violet",
      },
      {
        id: "pdf-to-excel",
        name: "PDF to Excel",
        description:
          "Extract structured tables from PDFs straight into Excel spreadsheets.",
        icon: "Table",
        route: "/tools/pdf-to-excel",
        popular: false,
        accent: "blue",
      },
      {
        id: "excel-to-pdf",
        name: "Excel to PDF",
        description:
          "Convert spreadsheets and charts into print-ready PDF reports.",
        icon: "FileSpreadsheet",
        route: "/tools/excel-to-pdf",
        popular: false,
        accent: "violet",
      },
      {
        id: "pdf-to-powerpoint",
        name: "PDF to PowerPoint",
        description:
          "Transform PDF pages into editable presentation slides effortlessly.",
        icon: "Presentation",
        route: "/tools/pdf-to-powerpoint",
        popular: false,
        accent: "blue",
      },
      {
        id: "powerpoint-to-pdf",
        name: "PowerPoint to PDF",
        description:
          "Save slide decks as crisp, fixed-layout PDF handouts.",
        icon: "MonitorPlay",
        route: "/tools/powerpoint-to-pdf",
        popular: false,
        accent: "violet",
      },
      {
        id: "pdf-to-jpg",
        name: "PDF to JPG",
        description:
          "Export every PDF page as a high-resolution JPG image file.",
        icon: "Image",
        route: "/tools/pdf-to-jpg",
        popular: true,
        accent: "violet",
      },
      {
        id: "jpg-to-pdf",
        name: "JPG to PDF",
        description:
          "Package photos and scanned JPG images into a single PDF file.",
        icon: "Images",
        route: "/tools/jpg-to-pdf",
        popular: false,
        accent: "blue",
      },
      {
        id: "pdf-to-png",
        name: "PDF to PNG",
        description:
          "Render PDF pages as lossless PNG images or a downloadable ZIP archive.",
        icon: "Image",
        route: "/tools/pdf-to-png",
        popular: false,
        accent: "violet",
      },
      {
        id: "png-to-pdf",
        name: "PNG to PDF",
        description:
          "Combine PNG screenshots and graphics into a single PDF document.",
        icon: "Images",
        route: "/tools/png-to-pdf",
        popular: false,
        accent: "blue",
      },
    ],
  },
  {
    id: "editing",
    name: "PDF Editing",
    description:
      "Annotate, brand, and polish documents with clean visual controls.",
    tools: [
      {
        id: "edit-pdf",
        name: "Edit PDF",
        description:
          "Add text, highlights, shapes, and annotations directly onto PDF pages.",
        icon: "FilePenLine",
        route: "/tools/edit-pdf",
        popular: false,
        accent: "blue",
      },
      {
        id: "add-watermark",
        name: "Add Watermark",
        description:
          "Stamp custom text or image watermarks to brand or mark drafts.",
        icon: "Stamp",
        route: "/tools/add-watermark",
        popular: false,
        accent: "violet",
      },
      {
        id: "add-page-numbers-edit",
        name: "Add Page Numbers",
        description:
          "Configure typography, margins, and positions for PDF page numbers.",
        icon: "ListOrdered",
        route: "/tools/add-page-numbers",
        popular: false,
        accent: "blue",
      },
    ],
  },
  {
    id: "security",
    name: "PDF Security",
    description:
      "Control access, sign approvals, and protect sensitive document content.",
    tools: [
      {
        id: "protect-pdf",
        name: "Protect PDF",
        description:
          "Encrypt sensitive PDFs with AES-256 password protection and permissions.",
        icon: "Lock",
        route: "/tools/protect-pdf",
        popular: false,
        accent: "blue",
      },
      {
        id: "unlock-pdf",
        name: "Unlock PDF",
        description:
          "Remove known password restrictions from authorized PDF files.",
        icon: "Unlock",
        route: "/tools/unlock-pdf",
        popular: false,
        accent: "violet",
      },
      {
        id: "pdf-metadata",
        name: "PDF Metadata",
        description:
          "Inspect, edit, or permanently strip Info and XMP metadata fields.",
        icon: "ShieldCheck",
        route: "/tools/pdf-metadata",
        popular: false,
        accent: "blue",
      },
      {
        id: "sign-pdf",
        name: "Sign PDF",
        description:
          "Apply cryptographic PKCS#12 PAdES digital signatures to your PDFs.",
        icon: "PenTool",
        route: "/tools/sign-pdf",
        popular: false,
        accent: "blue",
      },
      {
        id: "verify-signatures",
        name: "Verify PDF Signatures",
        description:
          "Inspect embedded digital signatures, detect tampering, and check certificate trust.",
        icon: "ShieldCheck",
        route: "/tools/verify-signatures",
        popular: false,
        accent: "violet",
      },
      {
        id: "redact-pdf",
        name: "Redact PDF",
        description:
          "Permanently remove confidential text, regions, and intersecting images.",
        icon: "EyeOff",
        route: "/tools/redact-pdf",
        popular: false,
        accent: "blue",
      },
    ],
  },
  {
    id: "ocr",
    name: "OCR & Document Scanning",
    description:
      "Extract searchable text from scanned PDFs and raster images cleanly on CPU.",
    tools: [
      {
        id: "ocr-pdf",
        name: "OCR PDF",
        description:
          "Extract page-by-page text from scanned or mixed digital/scanned PDFs.",
        icon: "ScanSearch",
        route: "/tools/ocr-pdf",
        popular: false,
        accent: "blue",
      },
      {
        id: "searchable-pdf",
        name: "Searchable PDF",
        description:
          "Add an invisible searchable OCR text layer onto scanned PDF documents.",
        icon: "FileText",
        route: "/tools/searchable-pdf",
        popular: false,
        accent: "violet",
      },
      {
        id: "image-to-text",
        name: "Image to Text",
        description:
          "Recognize printed text from PNG, JPG, TIFF, BMP, and WEBP images.",
        icon: "Image",
        route: "/tools/image-to-text",
        popular: false,
        accent: "blue",
      },
    ],
  },
  {
    id: "ai",
    name: "AI PDF Assistant",
    description:
      "Ask natural-language questions grounded in your uploaded PDFs with page citations.",
    tools: [
      {
        id: "chat-with-pdf",
        name: "Chat with PDF",
        description:
          "Ask questions about your PDFs and get grounded answers with verified page references.",
        icon: "MessageSquareText",
        route: "/tools/chat-with-pdf",
        popular: false,
        accent: "violet",
      },
      {
        id: "ai-research",
        name: "Multi-Doc Research & Reports",
        description:
          "Research 2–10 PDFs with Standard or Deep Reasoning, inspect citations, and synthesize PDF reports.",
        icon: "BookOpen",
        route: "/tools/ai-research",
        popular: true,
        accent: "blue",
      },
      {
        id: "ai-workflows",
        name: "AI Workflow Automation",
        description:
          "Automate repeatable multi-step AI pipelines across PDFs and inspect step execution history.",
        icon: "Workflow",
        route: "/tools/ai-workflows",
        popular: false,
        accent: "violet",
      },
      {
        id: "ai-pdf-summarizer",
        name: "AI PDF Summarizer",
        description:
          "Distill lengthy PDFs into short, medium, or detailed summaries with key findings and page references.",
        icon: "Sparkles",
        route: "/tools/ai-pdf-summarizer",
        popular: false,
        accent: "blue",
      },
      {
        id: "extract-pdf-information",
        name: "Extract Key Information",
        description:
          "Extract entities, dates, financial figures, contacts, and document identifiers with page references.",
        icon: "ScanSearch",
        route: "/tools/extract-pdf-information",
        popular: false,
        accent: "violet",
      },
      {
        id: "recognize-pdf-entities",
        name: "Named Entity Recognition",
        description:
          "Identify and group people, organizations, locations, dates, financials, contacts, and IDs with page links.",
        icon: "BrainCircuit",
        route: "/tools/recognize-pdf-entities",
        popular: false,
        accent: "blue",
      },
      {
        id: "extract-pdf-tables",
        name: "Table & Data Extraction",
        description:
          "Extract structured tables from digital and scanned PDFs with CSV and JSON export and page links.",
        icon: "Table",
        route: "/tools/extract-pdf-tables",
        popular: false,
        accent: "blue",
      },
      {
        id: "classify-pdf",
        name: "Classify Document",
        description:
          "Categorize PDFs by actual content into Financial, Legal, Medical, Employment, Educational, and more.",
        icon: "Tags",
        route: "/tools/classify-pdf",
        popular: false,
        accent: "violet",
      },
      {
        id: "pdf-insights",
        name: "Important Points & Insights",
        description:
          "Surface key takeaways, critical observations, risks, SWOT findings, and key metrics with page citations.",
        icon: "Lightbulb",
        route: "/tools/pdf-insights",
        popular: false,
        accent: "violet",
      },
      {
        id: "action-items",
        name: "Action Items & Deadlines",
        description:
          "Extract tasks, responsibilities, explicit/relative due dates, recurring obligations, and follow-up items.",
        icon: "ListChecks",
        route: "/tools/action-items",
        popular: false,
        accent: "violet",
      },
      {
        id: "compare-pdfs",
        name: "Compare Documents",
        description:
          "Compare two PDFs side by side for semantic, financial, date, entity, and structural differences.",
        icon: "GitCompareArrows",
        route: "/tools/compare-pdfs",
        popular: false,
        accent: "blue",
      },
      {
        id: "structured-report",
        name: "AI Structured Reports",
        description:
          "Generate customizable executive, financial, legal, or action reports and export to JSON, TXT, CSV, or PDF.",
        icon: "ScrollText",
        route: "/tools/structured-report",
        popular: false,
        accent: "violet",
      },
      {
        id: "translate-pdf",
        name: "AI PDF Translation",
        description:
          "Translate PDFs across 15 languages with side-by-side Unicode/RTL viewing and bilingual PDF export.",
        icon: "Languages",
        route: "/tools/translate-pdf",
        popular: true,
        accent: "blue",
      },
      {
        id: "contextual-analysis",
        name: "Contextual & Thematic Analysis",
        description:
          "Analyze document purpose, main/secondary themes, tone, assumptions, gaps, and rhetorical framing.",
        icon: "BrainCircuit",
        route: "/tools/contextual-analysis",
        popular: false,
        accent: "violet",
      },
      {
        id: "cross-language-analysis",
        name: "Cross-language Analysis",
        description:
          "Compare 2–5 multilingual PDFs for shared themes, contradictions, terminology shifts, and conclusions.",
        icon: "GitCompareArrows",
        route: "/tools/cross-language-analysis",
        popular: false,
        accent: "blue",
      },
      {
        id: "translation-history",
        name: "Translation History",
        description:
          "Review saved translations and analyses, filter by document, or manage history recording preferences.",
        icon: "ScrollText",
        route: "/tools/translation-history",
        popular: false,
        accent: "violet",
      },
    ],
  },
];

export const POPULAR_TOOLS = TOOL_CATEGORIES.flatMap((category) =>
  category.tools.filter((tool) => tool.popular)
);

export const TOOL_WORKSPACES = {
  "merge-pdf": {
    id: "merge-pdf",
    name: "Merge PDF",
    category: "PDF Organization",
    description:
      "Select two or more PDF documents to combine into a single unified file.",
    actionLabel: "Merge PDF",
    accept: ".pdf,application/pdf",
    allowedExtensions: [".pdf"],
    formatLabel: "PDF (.pdf)",
    multiple: true,
    minFiles: 2,
    maxFiles: 20,
    maxSizeMB: 25,
    icon: "Layers",
    optionsTitle: "Merge Order",
    optionsDescription:
      "Files will be combined in the order shown below once processing is enabled.",
  },
  "split-pdf": {
    id: "split-pdf",
    name: "Split PDF",
    category: "PDF Organization",
    description:
      "Upload a PDF file and choose how you want to separate pages into new documents.",
    actionLabel: "Split PDF",
    accept: ".pdf,application/pdf",
    allowedExtensions: [".pdf"],
    formatLabel: "PDF (.pdf)",
    multiple: false,
    minFiles: 1,
    maxFiles: 1,
    maxSizeMB: 25,
    icon: "Scissors",
    modes: [
      { id: "ranges", label: "Split by page range" },
      { id: "every-page", label: "Extract every page" },
    ],
  },
  "compress-pdf": {
    id: "compress-pdf",
    name: "Compress PDF",
    category: "PDF Compression",
    description:
      "Reduce PDF file size while keeping text crisp and images clear.",
    actionLabel: "Compress PDF",
    accept: ".pdf,application/pdf",
    allowedExtensions: [".pdf"],
    formatLabel: "PDF (.pdf)",
    multiple: true,
    minFiles: 1,
    maxFiles: 5,
    maxSizeMB: 25,
    icon: "Minimize2",
    modes: [
      { id: "recommended", label: "Recommended (Balanced quality)" },
      { id: "extreme", label: "Extreme (Smallest size)" },
      { id: "light", label: "Light (Highest quality)" },
    ],
  },
  "pdf-to-word": {
    id: "pdf-to-word",
    name: "PDF to Word",
    category: "PDF Conversion",
    description:
      "Convert a PDF document into an editable Microsoft Word (.docx) file.",
    actionLabel: "Convert to Word",
    accept: ".pdf,application/pdf",
    allowedExtensions: [".pdf"],
    formatLabel: "PDF (.pdf)",
    multiple: false,
    minFiles: 1,
    maxFiles: 1,
    maxSizeMB: 25,
    icon: "FileText",
  },
  "word-to-pdf": {
    id: "word-to-pdf",
    name: "Word to PDF",
    category: "PDF Conversion",
    description:
      "Convert Microsoft Word (.doc or .docx) documents into clean, portable PDFs.",
    actionLabel: "Convert to PDF",
    accept:
      ".doc,.docx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    allowedExtensions: [".doc", ".docx"],
    formatLabel: "Word (.doc, .docx)",
    multiple: false,
    minFiles: 1,
    maxFiles: 1,
    maxSizeMB: 25,
    icon: "FileUp",
  },
  "pdf-to-jpg": {
    id: "pdf-to-jpg",
    name: "PDF to JPG",
    category: "PDF Conversion",
    description:
      "Convert pages of a PDF document into crisp, high-resolution JPG images.",
    actionLabel: "Convert to JPG",
    accept: ".pdf,application/pdf",
    allowedExtensions: [".pdf"],
    formatLabel: "PDF (.pdf)",
    multiple: false,
    minFiles: 1,
    maxFiles: 1,
    maxSizeMB: 25,
    icon: "Image",
    modes: [
      { id: "pages", label: "Convert each page to JPG" },
      { id: "images", label: "Extract embedded images" },
    ],
  },
  "organize-pdf": {
    id: "organize-pdf",
    name: "Organize PDF",
    category: "PDF Organization",
    description:
      "Prepare a PDF file to reorder, rotate, or delete pages visually.",
    actionLabel: "Organize PDF",
    accept: ".pdf,application/pdf",
    allowedExtensions: [".pdf"],
    formatLabel: "PDF (.pdf)",
    multiple: false,
    minFiles: 1,
    maxFiles: 1,
    maxSizeMB: 25,
    icon: "LayoutGrid",
  },
};

export const AI_FEATURES = [
  {
    id: "chat-with-pdf",
    title: "Chat with PDF",
    description:
      "Ask natural-language questions and get cited answers directly from lengthy contracts, papers, or manuals.",
    icon: "MessageSquareText",
    route: "/tools/chat-with-pdf",
  },
  {
    id: "ai-pdf-summary",
    title: "AI PDF Summary",
    description:
      "Distill multi-page reports into executive briefs, bullet takeaways, and key action items in seconds.",
    icon: "Sparkles",
    route: "/tools/ai-pdf-summarizer",
  },
  {
    id: "ai-notes-generator",
    title: "AI Notes Generator",
    description:
      "Transform study guides, lectures, and handbooks into structured revision notes and practice questions.",
    icon: "NotebookPen",
  },
  {
    id: "document-translation",
    title: "Document Translation",
    description:
      "Translate entire PDFs across languages while keeping headings, tables, and document intent intact.",
    icon: "Languages",
    route: "/tools/translate-pdf",
  },
  {
    id: "ai-document-analysis",
    title: "AI Document Analysis",
    description:
      "Identify clauses, key entities, obligations, and structural insights automatically across your documents.",
    icon: "ScanSearch",
    route: "/tools/extract-pdf-information",
  },
  {
    id: "multi-document-research",
    title: "Multi-Doc Research & Reports",
    description:
      "Analyze 2–10 PDFs with deep multi-step reasoning, interactive citations, and searchable PDF report synthesis.",
    icon: "BookOpen",
    route: "/tools/ai-research",
  },
  {
    id: "ai-workflow-automation",
    title: "AI Workflow Automation",
    description:
      "Design ordered multi-step AI pipelines combining indexing, reasoning, comparison, and report generation.",
    icon: "Workflow",
    route: "/tools/ai-workflows",
  },
];

export const WHY_DOCUMATE_BENEFITS = [
  {
    id: "easy-management",
    title: "Easy PDF Management",
    description:
      "Clean, distraction-free workflows designed so anyone can merge, split, or convert documents in seconds.",
    icon: "Zap",
  },
  {
    id: "ai-assistance",
    title: "AI-Powered Document Assistance",
    description:
      "Built from the ground up to pair essential PDF utilities with intelligent summarization, Q&A, and analysis.",
    icon: "BrainCircuit",
  },
  {
    id: "secure-handling",
    title: "Secure Document Handling",
    description:
      "Privacy-first architecture with explicit file validation, encrypted transport, and strict access controls.",
    icon: "ShieldCheck",
  },
  {
    id: "simple-ux",
    title: "Simple User Experience",
    description:
      "Fast, responsive interface across desktop and mobile without cluttered ads or confusing menus.",
    icon: "Smile",
  },
];
