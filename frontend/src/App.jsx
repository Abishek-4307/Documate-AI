import { BrowserRouter, Route, Routes } from "react-router-dom";
import ProtectedRoute from "./components/ProtectedRoute";
import { AuthProvider } from "./context/AuthContext";
import MainLayout from "./layouts/MainLayout";
import AllToolsPage from "./pages/AllToolsPage";
import CompressPdfPage from "./pages/CompressPdfPage";
import ExtractPdfPage from "./pages/ExtractPdfPage";
import ForgotPasswordPage from "./pages/ForgotPasswordPage";
import HomePage from "./pages/HomePage";
import LoginPage from "./pages/LoginPage";
import MergePdfPage from "./pages/MergePdfPage";
import MyDocumentsPage from "./pages/MyDocumentsPage";
import NotFoundPage from "./pages/NotFoundPage";
import OrganizePdfPage from "./pages/OrganizePdfPage";
import PageNumbersPage from "./pages/PageNumbersPage";
import PdfToolPage from "./pages/PdfToolPage";
import ProfilePage from "./pages/ProfilePage";
import RegisterPage from "./pages/RegisterPage";
import RemovePagesPage from "./pages/RemovePagesPage";
import RotatePdfPage from "./pages/RotatePdfPage";
import SplitPdfPage from "./pages/SplitPdfPage";
import UploadPdfPage from "./pages/UploadPdfPage";

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <MainLayout>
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
              path="/tools/pdf-to-word"
              element={<PdfToolPage toolId="pdf-to-word" />}
            />
            <Route
              path="/tools/word-to-pdf"
              element={<PdfToolPage toolId="word-to-pdf" />}
            />
            <Route
              path="/tools/pdf-to-jpg"
              element={<PdfToolPage toolId="pdf-to-jpg" />}
            />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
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
        </MainLayout>
      </AuthProvider>
    </BrowserRouter>
  );
}
