import { Suspense, lazy } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import ProtectedRoute from "./components/ProtectedRoute";
import { AuthProvider } from "./context/AuthContext";
import MainLayout from "./layouts/MainLayout";
import ForgotPasswordPage from "./pages/ForgotPasswordPage";
import HomePage from "./pages/HomePage";
import LoginPage from "./pages/LoginPage";
import NotFoundPage from "./pages/NotFoundPage";
import RegisterPage from "./pages/RegisterPage";

const ActionItemsPage = lazy(() => import("./pages/ActionItemsPage"));
const ActivityHistoryPage = lazy(() => import("./pages/ActivityHistoryPage"));
const AiPdfChatPage = lazy(() => import("./pages/AiPdfChatPage"));
const AiResearchPage = lazy(() => import("./pages/AiResearchPage"));
const AiSettingsPage = lazy(() => import("./pages/AiSettingsPage"));
const AiWorkflowsPage = lazy(() => import("./pages/AiWorkflowsPage"));
const AiSummarizerPage = lazy(() => import("./pages/AiSummarizerPage"));
const AllToolsPage = lazy(() => import("./pages/AllToolsPage"));
const ClassifyDocumentPage = lazy(() => import("./pages/ClassifyDocumentPage"));
const CompareDocumentsPage = lazy(() => import("./pages/CompareDocumentsPage"));
const CompressPdfPage = lazy(() => import("./pages/CompressPdfPage"));
const ConvertPdfPage = lazy(() => import("./pages/ConvertPdfPage"));
const ConvertToPdfPage = lazy(() => import("./pages/ConvertToPdfPage"));
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const EditPdfPage = lazy(() => import("./pages/EditPdfPage"));
const ExtractInfoPage = lazy(() => import("./pages/ExtractInfoPage"));
const ExtractTablesPage = lazy(() => import("./pages/ExtractTablesPage"));
const ExtractPdfPage = lazy(() => import("./pages/ExtractPdfPage"));
const ImageToTextPage = lazy(() => import("./pages/ImageToTextPage"));
const ImportantInsightsPage = lazy(() => import("./pages/ImportantInsightsPage"));
const MergePdfPage = lazy(() => import("./pages/MergePdfPage"));
const MyDocumentsPage = lazy(() => import("./pages/MyDocumentsPage"));
const OcrPdfPage = lazy(() => import("./pages/OcrPdfPage"));
const OrganizePdfPage = lazy(() => import("./pages/OrganizePdfPage"));
const PageNumbersPage = lazy(() => import("./pages/PageNumbersPage"));
const PdfMetadataPage = lazy(() => import("./pages/PdfMetadataPage"));
const ProfilePage = lazy(() => import("./pages/ProfilePage"));
const ProtectPdfPage = lazy(() => import("./pages/ProtectPdfPage"));
const RecognizeEntitiesPage = lazy(() => import("./pages/RecognizeEntitiesPage"));
const RedactPdfPage = lazy(() => import("./pages/RedactPdfPage"));
const RemovePagesPage = lazy(() => import("./pages/RemovePagesPage"));
const RotatePdfPage = lazy(() => import("./pages/RotatePdfPage"));
const SearchablePdfPage = lazy(() => import("./pages/SearchablePdfPage"));
const SignPdfPage = lazy(() => import("./pages/SignPdfPage"));
const SplitPdfPage = lazy(() => import("./pages/SplitPdfPage"));
const StructuredReportPage = lazy(() => import("./pages/StructuredReportPage"));
const TranslatePdfPage = lazy(() => import("./pages/TranslatePdfPage"));
const UnlockPdfPage = lazy(() => import("./pages/UnlockPdfPage"));
const UploadPdfPage = lazy(() => import("./pages/UploadPdfPage"));
const VerifySignaturesPage = lazy(() => import("./pages/VerifySignaturesPage"));
const WatermarkPdfPage = lazy(() => import("./pages/WatermarkPdfPage"));

function RouteLoadingFallback() {
  return (
    <div className="flex min-h-[50vh] items-center justify-center px-4">
      <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-medium text-slate-600 shadow-sm">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" />
        Loading workspace...
      </div>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <MainLayout>
          <Suspense fallback={<RouteLoadingFallback />}>
            <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/tools" element={<AllToolsPage />} />
            <Route
              path="/tools/merge-pdf"
              element={
                <ProtectedRoute>
                  <MergePdfPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/split-pdf"
              element={
                <ProtectedRoute>
                  <SplitPdfPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/organize-pdf"
              element={
                <ProtectedRoute>
                  <OrganizePdfPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/rotate-pdf"
              element={
                <ProtectedRoute>
                  <RotatePdfPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/extract-pages"
              element={
                <ProtectedRoute>
                  <ExtractPdfPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/remove-pages"
              element={
                <ProtectedRoute>
                  <RemovePagesPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/add-page-numbers"
              element={
                <ProtectedRoute>
                  <PageNumbersPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/compress-pdf"
              element={
                <ProtectedRoute>
                  <CompressPdfPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/add-watermark"
              element={
                <ProtectedRoute>
                  <WatermarkPdfPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/edit-pdf"
              element={
                <ProtectedRoute>
                  <EditPdfPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/protect-pdf"
              element={
                <ProtectedRoute>
                  <ProtectPdfPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/unlock-pdf"
              element={
                <ProtectedRoute>
                  <UnlockPdfPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/pdf-metadata"
              element={
                <ProtectedRoute>
                  <PdfMetadataPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/redact-pdf"
              element={
                <ProtectedRoute>
                  <RedactPdfPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/sign-pdf"
              element={
                <ProtectedRoute>
                  <SignPdfPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/verify-signatures"
              element={
                <ProtectedRoute>
                  <VerifySignaturesPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/ocr-pdf"
              element={
                <ProtectedRoute>
                  <OcrPdfPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/searchable-pdf"
              element={
                <ProtectedRoute>
                  <SearchablePdfPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/image-to-text"
              element={
                <ProtectedRoute>
                  <ImageToTextPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/chat-with-pdf"
              element={
                <ProtectedRoute>
                  <AiPdfChatPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/ai-research"
              element={
                <ProtectedRoute>
                  <AiResearchPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/ai-workflows"
              element={
                <ProtectedRoute>
                  <AiWorkflowsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/ai-pdf-summarizer"
              element={
                <ProtectedRoute>
                  <AiSummarizerPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/extract-pdf-information"
              element={
                <ProtectedRoute>
                  <ExtractInfoPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/recognize-pdf-entities"
              element={
                <ProtectedRoute>
                  <RecognizeEntitiesPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/extract-pdf-tables"
              element={
                <ProtectedRoute>
                  <ExtractTablesPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/classify-pdf"
              element={
                <ProtectedRoute>
                  <ClassifyDocumentPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/pdf-insights"
              element={
                <ProtectedRoute>
                  <ImportantInsightsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/action-items"
              element={
                <ProtectedRoute>
                  <ActionItemsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/compare-pdfs"
              element={
                <ProtectedRoute>
                  <CompareDocumentsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/structured-report"
              element={
                <ProtectedRoute>
                  <StructuredReportPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/translate-pdf"
              element={
                <ProtectedRoute>
                  <TranslatePdfPage key="translate-tab" initialTab="translate" />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/contextual-analysis"
              element={
                <ProtectedRoute>
                  <TranslatePdfPage key="contextual-tab" initialTab="contextual" />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/cross-language-analysis"
              element={
                <ProtectedRoute>
                  <TranslatePdfPage
                    key="cross-language-tab"
                    initialTab="cross_language"
                  />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/translation-history"
              element={
                <ProtectedRoute>
                  <TranslatePdfPage key="history-tab" initialTab="history" />
                </ProtectedRoute>
              }
            />
            <Route
              path="/settings/ai"
              element={
                <ProtectedRoute>
                  <AiSettingsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/convert/from-pdf"
              element={
                <ProtectedRoute>
                  <ConvertPdfPage key="from-pdf" initialType="pdf_to_word" />
                </ProtectedRoute>
              }
            />
            <Route
              path="/convert/to-pdf"
              element={
                <ProtectedRoute>
                  <ConvertToPdfPage key="to-pdf" initialType="jpg_to_pdf" />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/pdf-to-word"
              element={
                <ProtectedRoute>
                  <ConvertPdfPage key="pdf-to-word" initialType="pdf_to_word" />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/pdf-to-excel"
              element={
                <ProtectedRoute>
                  <ConvertPdfPage key="pdf-to-excel" initialType="pdf_to_excel" />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/pdf-to-powerpoint"
              element={
                <ProtectedRoute>
                  <ConvertPdfPage
                    key="pdf-to-powerpoint"
                    initialType="pdf_to_powerpoint"
                  />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/pdf-to-jpg"
              element={
                <ProtectedRoute>
                  <ConvertPdfPage key="pdf-to-jpg" initialType="pdf_to_jpg" />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/pdf-to-png"
              element={
                <ProtectedRoute>
                  <ConvertPdfPage key="pdf-to-png" initialType="pdf_to_png" />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/word-to-pdf"
              element={
                <ProtectedRoute>
                  <ConvertToPdfPage key="word-to-pdf" initialType="word_to_pdf" />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/excel-to-pdf"
              element={
                <ProtectedRoute>
                  <ConvertToPdfPage
                    key="excel-to-pdf"
                    initialType="excel_to_pdf"
                  />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/powerpoint-to-pdf"
              element={
                <ProtectedRoute>
                  <ConvertToPdfPage
                    key="powerpoint-to-pdf"
                    initialType="powerpoint_to_pdf"
                  />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/jpg-to-pdf"
              element={
                <ProtectedRoute>
                  <ConvertToPdfPage key="jpg-to-pdf" initialType="jpg_to_pdf" />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tools/png-to-pdf"
              element={
                <ProtectedRoute>
                  <ConvertToPdfPage key="png-to-pdf" initialType="png_to_pdf" />
                </ProtectedRoute>
              }
            />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route
              path="/dashboard"
              element={
                <ProtectedRoute>
                  <DashboardPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/history"
              element={
                <ProtectedRoute>
                  <ActivityHistoryPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/upload"
              element={
                <ProtectedRoute>
                  <UploadPdfPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/documents"
              element={
                <ProtectedRoute>
                  <MyDocumentsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/profile"
              element={
                <ProtectedRoute>
                  <ProfilePage />
                </ProtectedRoute>
              }
            />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
          </Suspense>
        </MainLayout>
      </AuthProvider>
    </BrowserRouter>
  );
}
