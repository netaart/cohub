using System.Windows;
using System.Windows.Controls;
using System.Windows.Data;
using System.Windows.Input;
using System.Windows.Media;
using Cohub.Core;

namespace Cohub;

// WebView2 draws above WPF, so the tab hides its view under this panel.
internal sealed class RecoveryPanel : Grid
{
    private readonly TextBlock heading = new()
    {
        FontSize = 20,
        FontWeight = FontWeights.SemiBold,
        TextAlignment = TextAlignment.Center,
        TextWrapping = TextWrapping.Wrap,
    };

    private readonly TextBlock detail = new()
    {
        FontSize = 14,
        MaxWidth = 360,
        Margin = new Thickness(0, 8, 0, 24),
        TextAlignment = TextAlignment.Center,
        TextWrapping = TextWrapping.Wrap,
    };

    private readonly Button button = new()
    {
        MinWidth = 120,
        Padding = new Thickness(20, 8, 20, 8),
        HorizontalAlignment = HorizontalAlignment.Center,
        Foreground = Brushes.White,
        Cursor = Cursors.Hand,
        Template = PillTemplate(),
    };

    private SolidColorBrush accent = Brushes.Transparent;
    private SolidColorBrush hover = Brushes.Transparent;
    private bool retrying;

    public RecoveryPanel(Action retry)
    {
        button.Click += (_, _) => retry();
        button.MouseEnter += (_, _) => Paint();
        button.MouseLeave += (_, _) => Paint();
        var stack = new StackPanel { Margin = new Thickness(32), HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        stack.Children.Add(heading);
        stack.Children.Add(detail);
        stack.Children.Add(button);
        Children.Add(stack);
    }

    public void Present(PageFailure failure, bool retrying, EdgePalette palette)
    {
        Background = new SolidColorBrush(palette.Edge.Media());
        heading.Foreground = new SolidColorBrush(palette.Text.Media());
        detail.Foreground = new SolidColorBrush(palette.Muted.Media());
        accent = new SolidColorBrush(palette.Accent.Media());
        hover = new SolidColorBrush(palette.Accent.Mix(palette.Dark ? new Rgb(0xFF, 0xFF, 0xFF) : new Rgb(0, 0, 0), 0.12).Media());
        (heading.Text, detail.Text) = failure == PageFailure.Offline
            ? (Strings.L("You’re offline"), Strings.L("Cohub reconnects when your network is back."))
            : (Strings.L("Can’t reach Cohub"), Strings.L("Check your network or proxy. Cohub keeps trying."));
        this.retrying = retrying;
        button.Content = Strings.L(retrying ? "Connecting…" : "Try Again");
        Paint();
    }

    public void FocusRetry() => button.Focus();

    private void Paint()
    {
        button.Background = button.IsMouseOver && !retrying ? hover : accent;
        button.Opacity = retrying ? 0.7 : 1;
    }

    private static ControlTemplate PillTemplate()
    {
        var border = new FrameworkElementFactory(typeof(Border));
        border.SetValue(Border.CornerRadiusProperty, new CornerRadius(6));
        border.SetBinding(Border.BackgroundProperty, new Binding(nameof(Control.Background)) { RelativeSource = RelativeSource.TemplatedParent });
        border.SetBinding(Border.PaddingProperty, new Binding(nameof(Control.Padding)) { RelativeSource = RelativeSource.TemplatedParent });
        var content = new FrameworkElementFactory(typeof(ContentPresenter));
        content.SetValue(HorizontalAlignmentProperty, HorizontalAlignment.Center);
        content.SetValue(VerticalAlignmentProperty, VerticalAlignment.Center);
        border.AppendChild(content);
        return new ControlTemplate(typeof(Button)) { VisualTree = border };
    }
}
