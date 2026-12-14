import { BrowserRouter, Route, Routes } from "react-router-dom";
import MainLayout from "./layouts/MainLayout";
import AllToolsPage from "./pages/AllToolsPage";
import ForgotPasswordPage from "./pages/ForgotPasswordPage";
import HomePage from "./pages/HomePage";
import LoginPage from "./pages/LoginPage";
import NotFoundPage from "./pages/NotFoundPage";
import PdfToolPage from "./pages/PdfToolPage";
import RegisterPage from "./pages/RegisterPage";

export default function App() {
  return (
    <BrowserRouter>
      <MainLayout>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/tools" element={<AllToolsPage />} />
          <Route
            path="/tools/merge-pdf"
            element={<PdfToolPage toolId="merge-pdf" />}
          />
          <Route
            path="/tools/split-pdf"
            element={<PdfToolPage toolId="split-pdf" />}
          />
          <Route
            path="/tools/compress-pdf"
            element={<PdfToolPage toolId="compress-pdf" />}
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
          <Route
            path="/tools/organize-pdf"
            element={<PdfToolPage toolId="organize-pdf" />}
          />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </MainLayout>
    </BrowserRouter>
  );
}
